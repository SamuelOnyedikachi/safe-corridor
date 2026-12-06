/**
 * Premium UI round: theme preferences, circle tool, live-map draw gate, state/LGA data, launcher placement, messages and
 * attachments permissions, sample-data rename idempotency, and the platform/permission-aware assistant
 * (knowledge index, deep-link anchors, tool permission matrix, role filtering, audit).
 */
import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import { sql as rawSql, eq, and, like, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { parsePrefs, mergePrefs, themeFor, THEME_BOOT_SCRIPT, STYLE_KEY, normalizeMapStyle } from "@/lib/theme";
import { toGeoJSON, fromGeoJSON, circleRadius, moveCircle, circleRing, describe as describeFeature, type TFeature } from "@/lib/mapTools";
import { canUseLiveDrawTools } from "@/lib/drawGate";
import { drawRolesOr, envDefaults, mergeSettings } from "@/lib/settings";
import { NG_STATES, NG_STATES_LGAS, NG_SOURCE, lgasOf, matchState, matchLga, checkStateLga, resolveRegion, NG_ZONES } from "@/lib/ngGeo";
import { placeBadge, clampBox, safeLinks, routeQuestion, regionIn, parsePeriod, titleFrom } from "@/lib/ai/copilotShared";
import { checkUpload, cleanName, ATTACH_LIMITS } from "@/lib/messageFiles";
import { canUseMessages } from "@/lib/messages";
import { buildKnowledge } from "@/lib/ai/knowledge/scan";
import { KNOWLEDGE, knowledgeFor, rankKnowledge } from "@/lib/ai/knowledge";
import { allowedPages } from "@/lib/nav";
import { anchorId, fieldAnchor } from "@/lib/anchors";
import { resetProvider } from "@/lib/ai/provider";
import { invalidateAiSettings } from "@/lib/ai/config";
import { invalidateSettings } from "@/lib/settings";

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string, tenantType = "company"): M => ({ role, tenantId, tenantName: "x", tenantType }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> & { accountType?: string } = {}): Viewer =>
  ({ user: { id, accountType: over.accountType ?? "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

/* ------------------------------------------------------------------ pure ------------------------------------------------------------------ */

describe("theme follows the map style", () => {
  it("Night is dark, Day and OSM are light", () => {
    expect(themeFor("dark")).toBe("dark");
    expect(themeFor("light")).toBe("light");
    expect(themeFor("osm")).toBe("light");
  });
  it("parses and merges stored preferences, ignoring junk", () => {
    expect(parsePrefs({ mapStyle: "osm", markers: "realistic", sound: false, evil: "<x>" })).toEqual({ mapStyle: "osm", markers: "realistic", sound: false });
    expect(parsePrefs({ mapStyle: "neon", markers: 3 })).toEqual({});
    expect(parsePrefs("nope")).toEqual({});
    expect(mergePrefs({ mapStyle: "dark", markers: "symbol" }, { mapStyle: "light" })).toEqual({ mapStyle: "light", markers: "symbol" });
  });
  it("migrates older style names (night/day) and ignores unknown basemap overrides", () => {
    expect(normalizeMapStyle("night")).toBe("dark");
    expect(normalizeMapStyle("Day")).toBe("light");
    expect(normalizeMapStyle("openstreetmap")).toBe("osm");
    expect(normalizeMapStyle("satellite")).toBeNull();
    expect(parsePrefs({ mapStyle: "night" })).toEqual({ mapStyle: "dark" });
    expect(parsePrefs({ mapStyle: "day" })).toEqual({ mapStyle: "light" });
  });
  it("boot script reads the saved style before paint (no flash) and understands aliases", () => {
    expect(THEME_BOOT_SCRIPT).toContain(STYLE_KEY);
    expect(THEME_BOOT_SCRIPT).toContain("dataset.theme");
    expect(THEME_BOOT_SCRIPT).toContain("night");
    expect(THEME_BOOT_SCRIPT).toContain("day");
  });
});

describe("circle tool", () => {
  const c: TFeature = { id: "c1", kind: "circle", coords: [[7.49, 9.05], [7.5, 9.05]], color: "#4EA8FF" };
  it("round-trips through GeoJSON with its centre and radius", () => {
    const fc = toGeoJSON([c]);
    const f = fc.features[0]!;
    expect(f.geometry.type).toBe("Polygon");
    expect(f.properties!.tool).toBe("circle");
    expect(Math.round(f.properties!.radiusM)).toBe(Math.round(circleRadius(c)));
    const back = fromGeoJSON(fc).features[0]!;
    expect(back.kind).toBe("circle");
    expect(Math.abs(circleRadius(back) - circleRadius(c))).toBeLessThan(1);
    expect(back.coords[0]![0]).toBeCloseTo(7.49, 5);
  });
  it("ring points sit on the radius; centre handle moves the whole circle, edge handle changes the radius", () => {
    const r = circleRadius(c);
    expect(r).toBeGreaterThan(1000);
    expect(circleRing(c.coords[0]!, r, 16).length).toBe(16);
    const moved = moveCircle(c, 0, [7.6, 9.1]);
    expect(moved.coords[0]).toEqual([7.6, 9.1]);
    expect(Math.abs(circleRadius(moved) - r)).toBeLessThan(5);
    const grown = moveCircle(c, 1, [7.52, 9.05]);
    expect(circleRadius(grown)).toBeGreaterThan(r * 2.5);
    expect(describeFeature(c)).toMatch(/radius/i);
  });
});

describe("live-map drawing tools gate", () => {
  it("is off for everyone by default and never for anonymous visitors", () => {
    expect(envDefaults({}).liveDrawRoles).toEqual([]);
    expect(canUseLiveDrawTools(null, ["owner_admin"])).toBe(false);
    expect(canUseLiveDrawTools(viewer("u", [mem("owner_admin", "T")]), [])).toBe(false);
  });
  it("allows only the roles the super admin picked; super admin always", () => {
    expect(canUseLiveDrawTools(viewer("u", [mem("owner_admin", "T")]), ["owner_admin"])).toBe(true);
    expect(canUseLiveDrawTools(viewer("u", [mem("driver", "T")]), ["owner_admin"])).toBe(false);
    expect(canUseLiveDrawTools(viewer("p", [], { accountType: "passenger" }), ["owner_admin", "driver"])).toBe(false);
    expect(canUseLiveDrawTools(viewer("s", [], { isSuperAdmin: true }), [])).toBe(true);
  });
  it("drops unknown roles from saved settings", () => {
    expect(drawRolesOr(["owner_admin", "hacker", "driver"], [])).toEqual(["owner_admin", "driver"]);
    expect(drawRolesOr(42, ["finance"])).toEqual(["finance"]);
    expect(mergeSettings({ liveDrawRoles: ["control_operator", 4] }, envDefaults({})).liveDrawRoles).toEqual(["control_operator"]);
  });
});

describe("Nigerian states and LGAs", () => {
  it("bundles 36 states + FCT and 774 LGAs with a source", () => {
    expect(NG_STATES.length).toBe(37);
    expect(Object.values(NG_STATES_LGAS).reduce((s, l) => s + l.length, 0)).toBe(774);
    expect(NG_SOURCE.length).toBeGreaterThan(10);
  });
  it("limits LGAs to the chosen state and validates on the server", () => {
    expect(lgasOf("Rivers")).toContain("Port-Harcourt");
    expect(lgasOf("Rivers")).not.toContain("Abuja Municipal");
    expect(checkStateLga("Rivers", "Port Harcourt")).toEqual({ ok: true, state: "Rivers", lga: "Port-Harcourt" });
    expect(checkStateLga("Abuja", "AMAC")).toEqual({ ok: true, state: "FCT", lga: "Abuja Municipal" });
    const bad = checkStateLga("Rivers", "Abuja Municipal");
    expect(bad.ok).toBe(false);
    expect(checkStateLga("Atlantis").ok).toBe(false);
    expect(checkStateLga("", "").ok).toBe(true);
  });
  it("suggests the closest match for legacy free text", () => {
    expect(matchState("Lagos State").value).toBe("Lagos");
    expect(matchState("Anambar").suggestion).toBe("Anambra");
    expect(matchLga("Lagos", "Ikejja").suggestion).toBe("Ikeja");
  });
  it("maps 'north' to North-Central + North-East + North-West (19 states + FCT)", () => {
    const n = resolveRegion("north")!;
    expect([...n.zones].sort()).toEqual(["North-Central", "North-East", "North-West"]);
    expect(n.states.length).toBe(20);
    expect(n.states).toContain("FCT");
    expect(n.states).toContain("Kano");
    expect(n.states).not.toContain("Lagos");
    expect(resolveRegion("south")!.states.length).toBe(17);
    expect(Object.values(NG_ZONES).flat().length).toBe(37);
    expect(resolveRegion("Kano State")!.states).toEqual(["Kano"]);
    expect(resolveRegion("mars")).toBeNull();
  });
});

describe("AI launcher placement", () => {
  const vw = 1280, vh = 800, size = 40;
  const overlaps = (p: { x: number; y: number }, r: { left: number; top: number; right: number; bottom: number }) => p.x < r.right && p.x + size > r.left && p.y < r.bottom && p.y + size > r.top;
  it("sits at the remembered bottom-right corner when nothing is there", () => {
    expect(placeBadge({ edge: "right", ratio: 1 }, size, vw, vh, [])).toEqual({ x: vw - size - 12, y: vh - size - 12, edge: "right" });
  });
  it("never covers map controls, the centre footer nav, toasts or submit buttons", () => {
    const obstacles = [
      { left: 1180, top: 600, right: 1270, bottom: 790 }, // map controls bottom-right
      { left: 440, top: 730, right: 840, bottom: 790 }, // centre footer nav
      { left: 1000, top: 520, right: 1280, bottom: 580 }, // toast
    ];
    const p = placeBadge({ edge: "right", ratio: 1 }, size, vw, vh, obstacles)!;
    expect(p).not.toBeNull();
    for (const o of obstacles) expect(overlaps(p, o)).toBe(false);
  });
  it("moves to the other edge when its edge is full, respects safe-area insets, hides when there is no room", () => {
    const wall = { left: 1100, top: 0, right: 1280, bottom: 800 };
    expect(placeBadge({ edge: "right", ratio: 1 }, size, vw, vh, [wall])!.edge).toBe("left");
    const inset = { top: 0, right: 0, bottom: 34, left: 0 };
    expect(placeBadge({ edge: "right", ratio: 1 }, size, 390, 844, [], inset)!.y).toBe(844 - size - 12 - 34);
    expect(placeBadge({ edge: "right", ratio: 1 }, size, 390, 844, [{ left: 0, top: 0, right: 390, bottom: 844 }])).toBeNull();
  });
  it("keeps the overlay box on screen", () => {
    expect(clampBox({ x: 5000, y: -40, w: 9000, h: 100 }, 1280, 800)).toEqual({ x: 8, y: 8, w: 1264, h: 320 });
  });
});

describe("message attachments (pure checks)", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  it("accepts real images and voice notes, refuses wrong content, unknown types, empty and oversize files", () => {
    expect(checkUpload({ name: "a.png", mime: "image/png", bytes: png })).toMatchObject({ ok: true, kind: "image" });
    expect(checkUpload({ name: "v.webm", mime: "audio/webm;codecs=opus", bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]) })).toMatchObject({ ok: true, kind: "audio" });
    expect(checkUpload({ name: "a.png", mime: "image/png", bytes: Buffer.from("<script>") }).ok).toBe(false);
    expect(checkUpload({ name: "a.html", mime: "text/html", bytes: Buffer.from("<b>") }).ok).toBe(false);
    expect(checkUpload({ name: "e.png", mime: "image/png", bytes: Buffer.alloc(0) }).ok).toBe(false);
    const big = Buffer.concat([png, Buffer.alloc(ATTACH_LIMITS.maxBytes)]);
    expect(checkUpload({ name: "b.png", mime: "image/png", bytes: big }).ok).toBe(false);
  });
  it("cleans file names", () => {
    expect(cleanName("../../etc/passwd")).not.toContain("/");
    expect(cleanName('a<b>"c".pdf')).toBe("a_b_c_.pdf");
  });
  it("gives the top-bar messages icon only to people who may message", () => {
    expect(canUseMessages(null)).toBe(false);
    expect(canUseMessages(viewer("p", [], { accountType: "passenger" }))).toBe(false);
    expect(canUseMessages(viewer("a", [mem("agency_officer", "A", "agency")]))).toBe(false);
    expect(canUseMessages(viewer("d", [mem("driver", "T")]))).toBe(true);
    expect(canUseMessages(viewer("o", [mem("control_operator", "T")]))).toBe(true);
    expect(canUseMessages(viewer("s", [], { isSuperAdmin: true }))).toBe(true);
  });
});

describe("assistant routing and links (pure)", () => {
  it("routes live-data questions to a fixed tool and leaves how-to questions to the knowledge index", () => {
    expect(routeQuestion("How many operators are in the north?")).toEqual({ tool: "count_operators", args: { region: "north" } });
    expect(routeQuestion("Show delayed trips this week")).toEqual({ tool: "delayed_trips", args: { period: "week" } });
    expect(routeQuestion("List open incidents")).toMatchObject({ tool: "list_incidents", args: { status: "open" } });
    expect(routeQuestion("Where do I set driver details?")).toBeNull();
    expect(routeQuestion("drop table users")).toBeNull();
    expect(regionIn("operators in Kano state")).toBe("kano");
    expect(regionIn("any in the north-east")).toBe("north-east");
    expect(parsePeriod("yesterday please")).toBe("yesterday");
    expect(titleFrom("  hello   world ")).toBe("hello world");
  });
  it("keeps only same-site links to pages the person may open", () => {
    const allowed = [{ href: "/control", label: "Control room" }, { href: "/console", label: "Fleet" }];
    expect(safeLinks([{ href: "/console#drivers", label: "Drivers" }, { href: "/admin/settings", label: "x" }, { href: "https://evil.example", label: "x" }, { href: "//evil", label: "x" }, { href: "javascript:alert(1)", label: "x" }], allowed))
      .toEqual([{ href: "/console#drivers", label: "Drivers" }]);
  });
});

describe("knowledge index", () => {
  it("the committed index matches a fresh scan of the code (run npm run ai:knowledge after UI changes)", () => {
    const fresh = buildKnowledge();
    const committed = JSON.parse(fs.readFileSync("src/lib/ai/knowledge/site-index.json", "utf8"));
    expect(committed.entries).toEqual(JSON.parse(JSON.stringify(fresh.entries)));
    expect(fresh.entries.length).toBeGreaterThan(80);
  });
  it("every deep link resolves to an id on its page (a section anchor or a scanned field)", () => {
    const anchors = new Map<string, Set<string>>();
    for (const e of KNOWLEDGE) {
      if (e.kind === "guide") continue;
      const s = anchors.get(e.route) ?? new Set<string>();
      if (e.anchor) s.add(e.anchor);
      for (const f of e.fields ?? []) s.add(fieldAnchor(f.name));
      anchors.set(e.route, s);
    }
    const guides = KNOWLEDGE.filter((e) => e.kind === "guide" && e.anchor);
    expect(guides.length).toBeGreaterThan(10);
    for (const g of guides) expect(anchors.get(g.route)?.has(g.anchor!), `${g.title}: ${g.route}#${g.anchor}`).toBe(true);
    expect(anchorId("Drivers")).toBe("drivers");
    expect(anchorId("Map & style!")).toBe("map-and-style");
  });
  it("answers 'where do I set driver details' with a deep link to the drivers section", () => {
    const owner = viewer("o", [mem("owner_admin", "T")]);
    const hit = rankKnowledge("where do I set driver details", knowledgeFor(allowedPages(owner)), 1)[0]!;
    expect(hit.href).toMatch(/^\/console#(drivers|field-)/);
  });
  it("filters knowledge by role: no admin or finance pages for a control operator or a driver", () => {
    const control = knowledgeFor(allowedPages(viewer("c", [mem("control_operator", "T")])));
    const driver = knowledgeFor(allowedPages(viewer("d", [mem("driver", "T")])));
    const sup = knowledgeFor(allowedPages(viewer("s", [], { isSuperAdmin: true })));
    expect(sup.some((e) => e.route === "/admin/settings")).toBe(true);
    for (const set of [control, driver]) {
      expect(set.some((e) => e.route.startsWith("/admin/settings"))).toBe(false);
      expect(set.some((e) => e.route.startsWith("/finance"))).toBe(false);
    }
    expect(driver.some((e) => e.route === "/control")).toBe(false);
    expect(control.some((e) => e.route === "/control")).toBe(true);
    expect(sup.every((e) => !e.route.includes("["))).toBe(true);
  });
});

/* ------------------------------------------------------------------ DB ------------------------------------------------------------------ */

describe("DB: messages, assistant tools, sample-data seed", () => {
  const t: Record<string, string> = {};
  const u: Record<string, string> = {};
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings, ai_calls, ai_embeddings, message_attachments, ai_chat_sessions restart identity cascade`);
    invalidateSettings(); invalidateAiSettings();
    process.env.AI_PROVIDER = "mock"; resetProvider();
    for (const [k, name, state] of [["kano", "Sabon Gari Motors", "Kano"], ["jos", "Plateau Riders", "Plateau"], ["lagos", "Ojota Express", "Lagos"]] as const) {
      t[k] = (await db.insert(schema.tenants).values({ name, slug: `pt-${k}`, type: "company", state }).returning())[0]!.id;
    }
    t.agency = (await db.insert(schema.tenants).values({ name: "Police", slug: "pt-police", type: "agency" }).returning())[0]!.id;
    for (const k of ["owner", "control", "driver", "driver2", "outsider", "passenger", "agent"]) {
      u[k] = (await db.insert(schema.users).values({ username: `pt-${k}`, displayName: `P ${k}`, passwordHash: "x", accountType: k === "passenger" ? "passenger" : "staff" }).returning())[0]!.id;
    }
    await db.insert(schema.drivers).values([{ userId: u.driver!, tenantId: t.kano! }, { userId: u.driver2!, tenantId: t.lagos! }]);
    // One late trip and one incident per operator (Kano and Lagos).
    for (const k of ["kano", "lagos"]) {
      const route = (await db.insert(schema.routes).values({ tenantId: t[k]!, name: `${k} route`, origin: "A", destination: "B", path: [[7, 9], [7.1, 9.1]], expectedMinutes: 60 }).returning())[0]!.id;
      const veh = (await db.insert(schema.vehicles).values({ tenantId: t[k]!, plate: `${k.toUpperCase()}-001-AA`, seats: 14 }).returning())[0]!.id;
      const trip = (await db.insert(schema.trips).values({ tenantId: t[k]!, routeId: route, vehicleId: veh, code: `PT-${k}`, scheduledAt: new Date(Date.now() - 40 * 60_000), status: "scheduled" }).returning())[0]!.id;
      await db.insert(schema.incidents).values({ tenantId: t[k]!, tripId: trip, vehicleId: veh, trigger: "panic", severity: "high", status: "open", ackDeadline: new Date(Date.now() + 120_000) });
    }
  });

  const owner = () => viewer(u.owner!, [mem("owner_admin", t.kano!)]);
  const control = () => viewer(u.control!, [mem("control_operator", t.kano!)]);
  const driver = () => viewer(u.driver!, [mem("driver", t.kano!)]);
  const passenger = () => viewer(u.passenger!, [], { accountType: "passenger" });
  const sup = () => viewer(u.agent!, [], { isSuperAdmin: true });
  const central = () => viewer(u.agent!, [mem("central_operator", t.agency!, "platform")]);
  const agent = () => viewer(u.agent!, [mem("agency_officer", t.agency!, "agency")]);

  describe("assistant tool permission matrix", () => {
    it("operator admin counts only their own organisations; super admin and central see all; 'north' = NC+NE+NW", async () => {
      const { runTool } = await import("@/lib/ai/copilotTools");
      expect((await runTool(owner(), "count_operators", { region: "north" })).total).toBe(1);
      expect((await runTool(owner(), "count_operators", { region: "south" })).total).toBe(0);
      expect((await runTool(owner(), "count_operators", {})).rows.map((r) => r[0])).toEqual(["Sabon Gari Motors"]);
      expect((await runTool(sup(), "count_operators", { region: "north" })).total).toBe(2);
      expect((await runTool(sup(), "count_operators", { region: "south" })).total).toBe(1);
      expect((await runTool(central(), "count_operators", { region: "north" })).total).toBe(2);
    });
    it("delayed trips, incidents and vehicles follow the same tenant scope as the control room", async () => {
      const { runTool } = await import("@/lib/ai/copilotTools");
      expect((await runTool(owner(), "delayed_trips", { period: "today" })).total).toBe(1);
      expect((await runTool(sup(), "delayed_trips", { period: "today" })).total).toBe(2);
      expect((await runTool(control(), "list_incidents", { status: "open" })).total).toBe(1);
      expect((await runTool(sup(), "list_incidents", { status: "open" })).total).toBe(2);
      const veh = await runTool(owner(), "list_vehicles", {});
      expect(veh.rows.map((r) => r[0])).toEqual(["KANO-001-AA"]);
    });
    it("agency officers see only incidents granted to them (none here)", async () => {
      const { runTool, TOOLS } = await import("@/lib/ai/copilotTools");
      if (TOOLS.list_incidents.allowed(agent())) expect((await runTool(agent(), "list_incidents", {})).total).toBe(0);
    });
    it("passengers, drivers and outsiders get no data tools; a direct call is refused", async () => {
      const { runTool, toolsFor } = await import("@/lib/ai/copilotTools");
      const { canUseCopilot } = await import("@/lib/ai/copilot");
      expect(toolsFor(passenger())).toEqual([]);
      expect(canUseCopilot(passenger())).toBe(false);
      await expect(runTool(passenger(), "list_incidents", {})).rejects.toThrow("not_allowed");
      await expect(runTool(driver(), "list_incidents", {})).rejects.toThrow("not_allowed");
      await expect(runTool(driver(), "count_operators", {})).rejects.toThrow("not_allowed");
      await expect(runTool(viewer(u.outsider!, []), "delayed_trips", {})).rejects.toThrow("not_allowed");
      await expect(runTool(control(), "list_settlements", {})).rejects.toThrow("not_allowed");
    });
    it("results carry no personal data", async () => {
      const { runTool } = await import("@/lib/ai/copilotTools");
      const r = await runTool(sup(), "list_incidents", {});
      expect(JSON.stringify(r)).not.toMatch(/234\d{10}|P owner|P driver/);
    });
  });

  describe("assistant answers (mock provider)", () => {
    it("answers a north operators count with a table, logging the tool call as metadata only", async () => {
      const { copilotAnswer } = await import("@/lib/ai/copilot");
      const a = await copilotAnswer(owner(), "How many operators are in the north?");
      expect(a.result?.tool).toBe("count_operators");
      expect(a.result?.total).toBe(1);
      const calls = await db.select().from(schema.aiCalls).where(eq(schema.aiCalls.feature, "copilot.tool.count_operators"));
      expect(calls.at(-1)).toMatchObject({ ok: true, actorUserId: u.owner });
      expect(Object.keys(calls[0]!)).not.toContain("prompt");
    });
    it("refuses a tool the role can't use, says who to ask, and audits the denial", async () => {
      const { copilotAnswer } = await import("@/lib/ai/copilot");
      const a = await copilotAnswer(driver(), "List open incidents");
      expect(a.refused).toBe(true);
      expect(a.result).toBeUndefined();
      expect(a.text).toMatch(/ask/i);
      const denied = await db.select().from(schema.aiCalls).where(and(eq(schema.aiCalls.feature, "copilot.tool.list_incidents"), eq(schema.aiCalls.error, "denied")));
      expect(denied.length).toBe(1);
    });
    it("answers 'where do I set driver details' with an in-app deep link for the operator admin", async () => {
      const { copilotAnswer } = await import("@/lib/ai/copilot");
      const a = await copilotAnswer(owner(), "Where do I set driver details?");
      expect(a.links?.[0]?.href).toMatch(/^\/console#/);
      const c = await copilotAnswer(control(), "Where do I change platform settings for drawing tools?");
      expect((c.links ?? []).some((l) => l.href.startsWith("/admin/settings"))).toBe(false);
    });
    it("sessions are per user", async () => {
      const { askInSession, listSessions, getSession, deleteSession } = await import("@/lib/ai/copilot");
      const s = await askInSession(owner(), null, "How many operators are in the north?");
      expect(s.session.id).toBeTruthy();
      expect((await listSessions(u.owner!)).length).toBe(1);
      expect(await getSession(u.control!, s.session.id)).toBeNull();
      expect(await deleteSession(u.control!, s.session.id)).toBe(false);
      expect(await deleteSession(u.owner!, s.session.id)).toBe(true);
      expect((await listSessions(u.owner!)).length).toBe(0);
    });
  });

  describe("messages and attachments", () => {
    let thread = "", attId = "";
    it("control room sends a photo to its own driver; the driver and the operator can download, others cannot", async () => {
      const { saveUpload } = await import("@/lib/messageFiles");
      const { sendMessage } = await import("@/lib/messages");
      const up = await saveUpload(u.control!, { name: "photo.png", mime: "image/png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) });
      if ("error" in up) throw new Error(up.error);
      attId = up.meta.id;
      const res = await sendMessage({ viewer: control(), tenantId: t.kano!, scope: "driver", toDriverId: u.driver!, body: "See photo", attachmentIds: [attId] });
      if ("error" in res) throw new Error(res.error);
      thread = res.threadId!;
      const { canDownload } = await import("@/lib/messageFiles");
      expect(await canDownload(driver(), attId)).not.toBeNull();
      expect(await canDownload(owner(), attId)).not.toBeNull();
      expect(await canDownload(viewer(u.driver2!, [mem("driver", t.lagos!)]), attId)).toBeNull();
      expect(await canDownload(viewer(u.outsider!, [mem("owner_admin", t.lagos!)]), attId)).toBeNull();
      expect(await canDownload(passenger(), attId)).toBeNull();
      // Stored encrypted, not as the raw bytes.
      const [row] = await db.select().from(schema.messageAttachments).where(eq(schema.messageAttachments.id, attId));
      expect(Buffer.from(row!.dataEnc).includes(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    });
    it("cannot reuse someone else's upload or send to another operator's driver", async () => {
      const { saveUpload } = await import("@/lib/messageFiles");
      const { sendMessage } = await import("@/lib/messages");
      const mine = await saveUpload(u.outsider!, { name: "x.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.4 x") });
      if ("error" in mine) throw new Error(mine.error);
      const r = await sendMessage({ viewer: control(), tenantId: t.kano!, scope: "driver", toDriverId: u.driver!, body: "hi", attachmentIds: [mine.meta.id] });
      expect("error" in r && r.error).toMatch(/attachment/i);
      const r2 = await sendMessage({ viewer: control(), tenantId: t.lagos!, scope: "driver", toDriverId: u.driver2!, body: "hi" });
      expect("error" in r2 && r2.error).toBe("Not allowed.");
    });
    it("threads: participants and their operator staff can read; other operators cannot; unread counts are per user", async () => {
      const { canReadThread, threadsFor, unreadFor } = await import("@/lib/messages");
      expect((await canReadThread(driver(), thread)).ok).toBe(true);
      expect((await canReadThread(owner(), thread)).ok).toBe(true);
      expect((await canReadThread(viewer(u.outsider!, [mem("owner_admin", t.lagos!)]), thread)).ok).toBe(false);
      expect((await threadsFor(driver()))[0]).toMatchObject({ threadId: thread, unread: 1, attachments: 1 });
      expect(await unreadFor(u.driver!)).toBe(1);
      const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "message_send"));
      expect(audit.length).toBeGreaterThan(0);
    });
  });

  describe("theme preference on the account", () => {
    it("saves and merges map style / markers / sound", async () => {
      const { savePrefs, getPrefs } = await import("@/lib/prefs");
      await savePrefs(u.owner!, { mapStyle: "light" });
      await savePrefs(u.owner!, { markers: "realistic", junk: 1 });
      expect(await getPrefs(u.owner!)).toEqual({ mapStyle: "light", markers: "realistic" });
      expect(await getPrefs(u.control!)).toEqual({});
    });
  });

  describe("sample-data seed renames old demo rows in place, idempotently", () => {
    it("adopts legacy rows by key, renames them, and leaves real data alone", async () => {
      const { seedDemoAccounts, DEMO_NAMES, DEMO_ACCOUNTS } = await import("@/seed/demo-accounts");
      // Legacy rows as an older seed created them.
      const lines = (await db.insert(schema.tenants).values({ name: "Demo Corridor Lines", slug: "sc-demo-lines", type: "company", isDemo: true }).returning())[0]!.id;
      const oldUser = (await db.insert(schema.users).values({ username: "driver1.sc", email: "driver1.sc@collab.name.ng", displayName: "Demo Driver One", passwordHash: "x", isDemo: true }).returning())[0]!.id;
      const oldPark = (await db.insert(schema.parks).values({ tenantId: lines, name: "Garrison Park (demo)", lat: 4.8156, lon: 7.0498, state: "Rivers" }).returning())[0]!.id;
      const oldVeh = (await db.insert(schema.vehicles).values({ tenantId: lines, plate: "DEMO-101-SC", seats: 14 }).returning())[0]!.id;
      const oldRoute = (await db.insert(schema.routes).values({ tenantId: lines, name: "x", origin: "a", destination: "b", path: [[7, 4.8], [7.4, 9]], expectedMinutes: 600 }).returning())[0]!.id;
      const oldTrip = (await db.insert(schema.trips).values({ tenantId: lines, routeId: oldRoute, vehicleId: oldVeh, code: "SC-DEMO-1234", scheduledAt: new Date(Date.now() + 3_600_000), status: "boarding" }).returning())[0]!.id;
      // Real data that happens to look similar: must not change.
      const realPark = (await db.insert(schema.parks).values({ tenantId: t.lagos!, name: "Garrison Park (demo)", lat: 4.8, lon: 7.0, state: "Rivers" }).returning())[0]!.id;
      const realVeh = (await db.insert(schema.vehicles).values({ tenantId: t.lagos!, plate: "DEMO-101-SC", seats: 14 }).returning())[0]!.id;
      const realRoute = (await db.insert(schema.routes).values({ tenantId: t.lagos!, name: "r", origin: "a", destination: "b", path: [[7, 4.8], [7.4, 9]], expectedMinutes: 600 }).returning())[0]!.id;
      const realTrip = (await db.insert(schema.trips).values({ tenantId: t.lagos!, routeId: realRoute, vehicleId: realVeh, code: "SC-DEMO-9999", scheduledAt: new Date(), status: "scheduled" }).returning())[0]!.id;

      const env = { DEMO_ACCOUNT_PASSWORD: "unit-test-only-" + Math.random().toString(36).slice(2), DEMO_CANCEL_PIN: "2468", DEMO_DURESS_PIN: "1357" };
      const a = await seedDemoAccounts(env);
      const counts = async () => ({
        parks: (await db.select().from(schema.parks).where(eq(schema.parks.tenantId, lines))).length,
        vehicles: (await db.select().from(schema.vehicles).where(eq(schema.vehicles.tenantId, lines))).length,
        users: (await db.select().from(schema.users).where(eq(schema.users.isDemo, true))).length,
        trips: (await db.select().from(schema.trips).where(eq(schema.trips.tenantId, lines))).length,
      });
      const first = await counts();
      const b = await seedDemoAccounts(env);
      expect(await counts()).toEqual(first);
      expect(b.trips).toEqual(a.trips);

      const [park] = await db.select().from(schema.parks).where(eq(schema.parks.id, oldPark));
      expect(park).toMatchObject({ name: DEMO_NAMES.garrison, seedKey: "demo-park-garrison", lga: "Port-Harcourt" });
      const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, oldVeh));
      expect(veh).toMatchObject({ plate: DEMO_NAMES.plates.v1, seedKey: "demo-vehicle-v1" });
      const [trip] = await db.select().from(schema.trips).where(eq(schema.trips.id, oldTrip));
      expect(a.trips.boarding).toBe(oldTrip);
      expect(trip!.code).toMatch(/^SC-[A-Z0-9]{5}$/);
      const [usr] = await db.select().from(schema.users).where(eq(schema.users.id, oldUser));
      expect(usr!.displayName).toBe(DEMO_ACCOUNTS.find((x) => x.short === "driver1")!.name);
      const [ten] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, lines));
      expect(ten!.name).toBe("Garden City Motors");

      // No "Demo"/"(demo)"/DEMO- left in the sample organisations' visible names.
      const sample = (await db.select({ id: schema.tenants.id }).from(schema.tenants).where(like(schema.tenants.slug, "sc-demo-%"))).map((x) => x.id);
      const names = [
        ...(await db.select({ n: schema.tenants.name }).from(schema.tenants).where(inArray(schema.tenants.id, sample))).map((x) => x.n),
        ...(await db.select({ n: schema.parks.name }).from(schema.parks).where(inArray(schema.parks.tenantId, sample))).map((x) => x.n),
        ...(await db.select({ n: schema.routes.name }).from(schema.routes).where(inArray(schema.routes.tenantId, sample))).map((x) => x.n),
        ...(await db.select({ n: schema.vehicles.plate }).from(schema.vehicles).where(inArray(schema.vehicles.tenantId, sample))).map((x) => x.n),
        ...(await db.select({ n: schema.trips.code }).from(schema.trips).where(inArray(schema.trips.tenantId, sample))).map((x) => x.n),
        ...(await db.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.isDemo, true))).map((x) => x.n),
      ];
      expect(names.filter((n) => /demo/i.test(n))).toEqual([]);

      // Real rows untouched.
      expect((await db.select().from(schema.parks).where(eq(schema.parks.id, realPark)))[0]).toMatchObject({ name: "Garrison Park (demo)", seedKey: null });
      expect((await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, realVeh)))[0]).toMatchObject({ plate: "DEMO-101-SC", seedKey: null });
      expect((await db.select().from(schema.trips).where(eq(schema.trips.id, realTrip)))[0]!.code).toBe("SC-DEMO-9999");
    }, 120_000);
  });
});

describe("AI launcher edge tab (no free spot for the badge)", () => {
  it("falls back to a slim tab at the screen edge that still avoids obstacles", async () => {
    const { placeTab, placeBadge } = await import("@/lib/ai/copilotShared");
    // A phone-width form: inputs span the content column (16px margins), nothing at the very edge.
    const rows = Array.from({ length: 16 }, (_, i) => ({ left: 16, top: 60 + i * 48, right: 374, bottom: 100 + i * 48 }));
    expect(placeBadge({ edge: "right", ratio: 1 }, 40, 390, 844, rows)).toBeNull();
    const t = placeTab({ edge: "right", ratio: 1 }, 12, 44, 390, 844, rows)!;
    expect(t.x).toBe(390 - 12);
    for (const r of rows) expect(t.x >= r.right || t.x + 12 <= r.left || t.y >= r.bottom || t.y + 44 <= r.top).toBe(true);
    expect(placeTab({ edge: "right", ratio: 1 }, 12, 44, 390, 844, [{ left: 0, top: 0, right: 390, bottom: 844 }])).toBeNull();
  });
});
