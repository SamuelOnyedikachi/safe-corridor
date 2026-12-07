/**
 * The assistant on the highway-care features: private trips, the landmark review queue, ambulance requests and ambulance
 * services, through query_metrics and short list tools, with the same scoping as the pages (central/super for private
 * trips; corridor admin/central for landmarks; control-room incident scope for ambulance requests; super admin for providers).
 * Private travellers never count as an operator, and no names or phones leave the database.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { invalidateSettings } from "@/lib/settings";
import { resetProvider } from "@/lib/ai/provider";
import { AI_DEFAULTS, invalidateAiSettings, saveAiSettings } from "@/lib/ai/config";
import { parseAnalytic } from "@/lib/ai/metrics";
import { routeQuestion } from "@/lib/ai/copilotShared";

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string, tenantName = "x", tenantType = "company"): M => ({ role, tenantId, tenantName, tenantType }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> = {}): Viewer =>
  ({ user: { id, accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

describe("router (pure)", () => {
  it.each([
    ["How many private trips this week?", { entity: "private_trips", measure: "count", period: "week" }],
    ["How many private trips are overdue?", { entity: "private_trips", measure: "overdue" }],
    ["Private trips by destination state this month", { entity: "private_trips", groupBy: "destination" }],
    ["How many landmarks are pending review?", { entity: "landmarks", measure: "pending" }],
    ["Pending hospitals by state", { entity: "landmarks", measure: "pending", groupBy: "state" }],
    ["How many landmarks by kind?", { entity: "landmarks", groupBy: "kind" }],
    ["How many schools do we have in the north?", { entity: "landmarks", filters: { kind: "school", region: "north" } }],
    ["Which ambulance service accepted the most requests this month?", { entity: "ambulance_jobs", measure: "accepted", groupBy: "provider" }],
    ["Average time for ambulances to accept requests", { entity: "ambulance_jobs", measure: "avg_accept_min" }],
    ["How many ambulance services are pending verification?", { entity: "ambulance_providers", filters: { status: "pending" } }],
  ] as const)("%s", (q, want) => {
    const s = parseAnalytic(q, null, /north/.test(q) ? "north" : undefined);
    expect(s, q).not.toBeNull();
    for (const [k, v] of Object.entries(want)) expect((s as unknown as Record<string, unknown>)[k], `${q}: ${k}`).toEqual(k === "filters" ? expect.objectContaining(v as object) : v);
  });
  it("routes list questions to the new list tools", () => {
    expect(routeQuestion("show the landmark review queue")?.tool).toBe("landmark_review");
    expect(routeQuestion("list open ambulance requests")?.tool).toBe("list_ambulance_jobs");
    expect(routeQuestion("show ambulance services that applied")?.tool).toBe("list_ambulance_providers");
    expect(routeQuestion("show active private trips")?.tool).toBe("list_private_trips");
  });
});

describe("DB: private trips, landmarks and ambulances in the assistant", () => {
  const t: Record<string, string> = {};
  const u: Record<string, string> = {};
  const DAY = 86_400_000;
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, landmarks, ambulance_providers, private_trips, private_travellers, audit_log, outbox, platform_settings, ai_calls restart identity cascade`);
    invalidateSettings(); invalidateAiSettings();
    process.env.AI_PROVIDER = "mock"; resetProvider();
    t.op = (await db.insert(schema.tenants).values({ name: "Lokoja Line", slug: "hc-op", type: "company", state: "Kogi" }).returning())[0]!.id;
    t.other = (await db.insert(schema.tenants).values({ name: "Benue Links", slug: "hc-other", type: "company", state: "Benue" }).returning())[0]!.id;
    t.priv = (await db.insert(schema.tenants).values({ name: "Private travellers", slug: "private-travellers", type: "fleet", controlRoom: "central" }).returning())[0]!.id;
    t.central = (await db.insert(schema.tenants).values({ name: "Central", slug: "hc-central", type: "platform" }).returning())[0]!.id;
    for (const k of ["super", "central", "corridor", "control", "owner"]) u[k] = (await db.insert(schema.users).values({ username: `hc-${k}`, displayName: `HC ${k}`, passwordHash: "x", accountType: "staff", isSuperAdmin: k === "super" }).returning())[0]!.id;
    await saveAiSettings({ ...AI_DEFAULTS, perUserPerHour: 500 }, u.super!);
    // Operator: 3 buses. Private: 2 cars (must not count as an operator fleet).
    const bus = (await db.insert(schema.vehicles).values([1, 2, 3].map((i) => ({ tenantId: t.op!, plate: `KGI-${i}-AA`, seats: 18 }))).returning())[0]!.id;
    const otherBus = (await db.insert(schema.vehicles).values({ tenantId: t.other!, plate: "BEN-1-AA", seats: 18 }).returning())[0]!.id;
    const cars = (await db.insert(schema.vehicles).values([1, 2].map((i) => ({ tenantId: t.priv!, plate: `PRV-${i}-ZZ`, seats: 4, ownerPhoneHash: hmac(`0803000000${i}`) }))).returning()).map((r) => r.id);
    const route = (await db.insert(schema.routes).values({ tenantId: t.priv!, name: "Lagos – Abuja (private)", origin: "Lagos", destination: "Abuja", path: [[3.4, 6.5], [7.5, 9.0]], expectedMinutes: 600, source: "private" }).returning())[0]!.id;
    const opRoute = (await db.insert(schema.routes).values({ tenantId: t.op!, name: "Lokoja – Abuja", origin: "Lokoja", destination: "Abuja", path: [[6.7, 7.8], [7.5, 9.0]], expectedMinutes: 240 }).returning())[0]!.id;
    // Private trips: 3 in the last week (1 on the road and overdue, 1 on the road, 1 arrived).
    const ptrip = async (code: string, daysAgo: number, status: "departed" | "arrived", overdue: boolean, origin: string, dest: string, car: string) => {
      const at = new Date(Date.now() - daysAgo * DAY);
      const id = (await db.insert(schema.trips).values({ tenantId: t.priv!, routeId: route, vehicleId: car, code, scheduledAt: at, departedAt: at, status, kind: "private" }).returning())[0]!.id;
      await db.insert(schema.privateTrips).values({ tripId: id, phoneHash: hmac("08030000001"), originState: origin, originLabel: `${origin} town`, destState: dest, destLabel: `${dest} town`, destLat: 9, destLon: 7.5, expectedArrivalAt: new Date(at.getTime() + 8 * 3_600_000), overdueRaisedAt: overdue ? new Date() : null, endedAt: status === "arrived" ? new Date() : null, createdAt: at });
      return id;
    };
    await ptrip("PV-1", 0, "departed", true, "Lagos", "Federal Capital Territory", cars[0]!);
    await ptrip("PV-2", 1, "departed", false, "Lagos", "Oyo", cars[1]!);
    await ptrip("PV-3", 3, "arrived", false, "Federal Capital Territory", "Lagos", cars[0]!);
    await db.insert(schema.privateTravellers).values({ phoneHash: hmac("08030000001"), nameEnc: encrypt("Chiamaka Private"), phoneEnc: encrypt("08030000001") });
    // One operator trip (counts as a trip; private ones must not).
    await db.insert(schema.trips).values({ tenantId: t.op!, routeId: opRoute, vehicleId: bus, code: "OP-1", scheduledAt: new Date(Date.now() - DAY), status: "arrived" });
    // Landmarks: 3 pending health (2 hospitals Kogi, 1 health centre FCT), 2 approved police, 1 school (approved), 1 rejected.
    const lm = (name: string, kind: string, state: string, reviewStatus: string, osm: boolean) => ({ name, kind, state, lat: 8, lon: 7, reviewStatus, osmId: osm ? `node/${name.length}${kind}` : null, source: osm ? "OpenStreetMap contributors, ODbL" : "manual" });
    await db.insert(schema.landmarks).values([
      lm("General Hospital Lokoja", "hospital", "Kogi", "pending", true), lm("FMC Lokoja", "hospital", "Kogi", "pending", true), lm("PHC Kubwa", "health", "Federal Capital Territory", "pending", true),
      lm("Police Div Lokoja", "police", "Kogi", "approved", true), lm("Police Div Abaji", "police", "FCT", "approved", false), lm("Govt Sec School", "school", "Kano", "approved", true), lm("Closed clinic", "health", "Kogi", "rejected", true),
    ]);
    // Ambulance services: 1 verified (Kogi, private, 2 units), 1 pending (Benue, government).
    const amb = (await db.insert(schema.tenants).values({ name: "Lokoja Rapid Response", slug: "hc-amb", type: "agency" }).returning())[0]!.id;
    const prov = (await db.insert(schema.ambulanceProviders).values({ tenantId: amb, orgName: "Lokoja Rapid Response", providerType: "private", contactName: "Dr Okafor", contactEmail: "a@example.com", phones: ["08035550000"], baseState: "Kogi", baseLat: 7.8, baseLon: 6.7, status: "verified", units: 2 }).returning())[0]!.id;
    await db.insert(schema.ambulanceProviders).values({ orgName: "Makurdi State Ambulance", providerType: "government", contactName: "Mr Tor", contactEmail: "b@example.com", phones: ["08035551111"], baseState: "Benue", baseLat: 7.7, baseLon: 8.5, status: "pending", units: 1 });
    // Ambulance requests: on an operator incident (2: one accepted after 4 min, one declined) and on the other operator's incident (1 open).
    const inc = async (tenant: string, vehicle: string) => (await db.insert(schema.incidents).values({ tenantId: tenant, vehicleId: vehicle, trigger: "crash", severity: "high", status: "open", ackDeadline: new Date(), description: "x" }).returning())[0]!.id;
    const i1 = await inc(t.op!, bus), i2 = await inc(t.other!, otherBus);
    const sent = new Date(Date.now() - 2 * 3_600_000);
    await db.insert(schema.dispatches).values([
      { incidentId: i1, agencyTenantId: amb, kind: "ambulance", providerId: prov, unit: "Lokoja Rapid Response", status: "en_route", createdAt: sent, acceptedAt: new Date(sent.getTime() + 4 * 60_000) },
      { incidentId: i1, agencyTenantId: amb, kind: "ambulance", providerId: prov, unit: "Lokoja Rapid Response", status: "declined", createdAt: sent, declinedAt: new Date(sent.getTime() + 60_000) },
      { incidentId: i2, agencyTenantId: amb, kind: "ambulance", providerId: prov, unit: "Lokoja Rapid Response", status: "requested", createdAt: sent },
    ]);
  }, 60_000);
  afterEach(() => resetProvider());
  afterAll(() => resetProvider());

  const sup = () => viewer(u.super!, [], { isSuperAdmin: true });
  const central = () => viewer(u.central!, [mem("central_operator", t.central!, "Central", "platform")]);
  const corridor = () => viewer(u.corridor!, [mem("corridor_admin", t.central!, "Central", "platform")]);
  const control = () => viewer(u.control!, [mem("control_operator", t.op!, "Lokoja Line")]);
  const owner = () => viewer(u.owner!, [mem("owner_admin", t.op!, "Lokoja Line")]);
  const ask = async (v: Viewer, q: string) => (await import("@/lib/ai/copilot")).copilotAnswer(v, q, []);
  const tool = async (v: Viewer, name: string, args: Record<string, unknown> = {}) => (await import("@/lib/ai/copilotTools")).runTool(v, name as never, args);
  const metrics = (v: Viewer, spec: Record<string, unknown>) => tool(v, "query_metrics", spec);

  it("counts private trips, active and overdue ones, and groups them by state", async () => {
    expect((await metrics(sup(), { entity: "private_trips", period: "week" })).rows[0]?.[0]).toBe("3");
    expect((await metrics(central(), { entity: "private_trips", measure: "active", period: "week" })).rows[0]?.[0]).toBe("2");
    expect((await metrics(sup(), { entity: "private_trips", measure: "overdue", period: "week" })).rows[0]?.[0]).toBe("1");
    const r = await metrics(sup(), { entity: "private_trips", groupBy: "origin", period: "week" });
    expect(r.rows.map((x) => x[0])).toEqual(["Lagos", "FCT (Abuja)"]);
    const a = await ask(sup(), "How many private trips are overdue?");
    expect(a.result?.tool).toBe("query_metrics");
    expect(a.text).toMatch(/^1 overdue private trip/);
  });
  it("private travellers are not an operator: fleet, operator and trip figures leave them out", async () => {
    expect((await metrics(sup(), { entity: "vehicles" })).rows[0]?.[0]).toBe("4");
    expect((await metrics(sup(), { entity: "operators" })).rows[0]?.[0]).toBe("2");
    expect((await metrics(sup(), { entity: "trips", period: "week" })).rows[0]?.[0]).toBe("1");
    const fleet = await metrics(sup(), { entity: "vehicles", groupBy: "operator" });
    expect(fleet.rows.map((x) => x[0])).not.toContain("Private travellers");
    expect((await tool(sup(), "list_vehicles")).total).toBe(4);
    expect((await tool(sup(), "count_operators")).total).toBe(2);
  });
  it("private trips are central-only; an operator can't see them", async () => {
    await expect(metrics(control(), { entity: "private_trips" })).rejects.toThrow("not_allowed");
    await expect(tool(owner(), "list_private_trips")).rejects.toThrow("not_allowed");
    const a = await ask(owner(), "How many private trips this week?");
    expect(a.refused).toBe(true);
    const l = await tool(central(), "list_private_trips", { status: "overdue" });
    expect(l.total).toBe(1);
    expect(l.rows[0]).toEqual(expect.arrayContaining(["PV-1", "Lagos", "Federal Capital Territory", "overdue"]));
  });
  it("landmark review queue: pending counts by kind and state, and the list tool", async () => {
    expect((await metrics(corridor(), { entity: "landmarks", measure: "pending" })).rows[0]?.[0]).toBe("3");
    const byKind = await metrics(sup(), { entity: "landmarks", measure: "pending", groupBy: "kind" });
    expect(byKind.rows[0]?.[0]).toBe("Hospital");
    const byState = await metrics(sup(), { entity: "landmarks", groupBy: "state" });
    expect(byState.rows.map((x) => x[0])).toEqual(expect.arrayContaining(["Kogi", "FCT (Abuja)", "Kano"]));
    expect(byState.rows.find((x) => x[0] === "FCT (Abuja)")?.[1]).toBe("2");
    expect((await metrics(sup(), { entity: "landmarks", filters: { kind: "school", region: "north" } })).rows[0]?.[0]).toBe("1");
    const q = await tool(corridor(), "landmark_review");
    expect(q.total).toBe(3);
    expect(q.summary).toMatch(/^3 landmarks waiting for review \(2 hospital, 1 health centre\)/);
    expect(q.link?.href).toBe("/admin/landmarks/review");
    const a = await ask(central(), "How many landmarks are pending review?");
    expect(a.text).toMatch(/^3 landmarks pending review/);
    await expect(metrics(control(), { entity: "landmarks" })).rejects.toThrow("not_allowed");
  });
  it("ambulance requests follow the control-room incident scope", async () => {
    expect((await metrics(sup(), { entity: "ambulance_jobs", period: "week" })).rows[0]?.[0]).toBe("3");
    expect((await metrics(control(), { entity: "ambulance_jobs", period: "week" })).rows[0]?.[0]).toBe("2");
    expect((await metrics(sup(), { entity: "ambulance_jobs", measure: "avg_accept_min", period: "week" })).rows[0]?.[0]).toBe("4 min");
    expect((await metrics(sup(), { entity: "ambulance_jobs", measure: "accept_rate", period: "week" })).rows[0]?.[0]).toBe("50%");
    expect((await metrics(sup(), { entity: "ambulance_jobs", measure: "open", period: "week" })).rows[0]?.[0]).toBe("2");
    const l = await tool(control(), "list_ambulance_jobs", { status: "open" });
    expect(l.total).toBe(1);
    expect(l.rows[0]?.[0]).toBe("Lokoja Rapid Response");
    const a = await ask(sup(), "Which ambulance service accepted the most requests this month?");
    expect(a.text).toMatch(/^Lokoja Rapid Response has the most accepted ambulance requests: 1/);
  });
  it("ambulance services are super-admin only", async () => {
    expect((await metrics(sup(), { entity: "ambulance_providers", filters: { status: "pending" } })).rows[0]?.[0]).toBe("1");
    expect((await metrics(sup(), { entity: "ambulance_providers", measure: "units" })).rows[0]?.[0]).toBe("3");
    const l = await tool(sup(), "list_ambulance_providers");
    expect(l.summary).toBe("2 ambulance services: 1 verified, 1 pending, 0 rejected or suspended.");
    await expect(metrics(central(), { entity: "ambulance_providers" })).rejects.toThrow("not_allowed");
    const { toolsFor } = await import("@/lib/ai/copilotTools");
    expect(toolsFor(central()).map((x) => x.name)).not.toContain("list_ambulance_providers");
    expect(toolsFor(central()).map((x) => x.name)).toEqual(expect.arrayContaining(["list_private_trips", "landmark_review", "list_ambulance_jobs"]));
  });
  it("no names, phones or contact details in results or answers", async () => {
    const outs = [
      await ask(sup(), "Private trips by destination state this week"),
      await tool(sup(), "list_private_trips"),
      await tool(sup(), "list_ambulance_providers"),
      await tool(sup(), "list_ambulance_jobs"),
      await ask(sup(), "How many ambulance services are pending verification?"),
    ];
    const blob = JSON.stringify(outs);
    expect(blob).not.toMatch(/0803\d{7}|Chiamaka|Okafor|Mr Tor|example\.com/);
  });
});
