/**
 * Map tools (t109u/t110u): area shapes and the bound-parameter geometry filter, the area query's scoping and masking
 * (operator admin vs super admin), query_metrics with an area, kept measurements, the compact toolbar groups and the
 * nearest landmark search.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { PgDialect } from "drizzle-orm/pg-core";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { invalidateSettings } from "@/lib/settings";
import { normalizeArea, pointInArea, areaPolygons, type Area } from "@/lib/area/geometry";
import { areaCond } from "@/lib/area/sql";
import { addMeasurement, asHexColor, contrastInk, measureColors, measureFeatures, measurementLabel, measurementValid, parseMeasurements, removeMeasurement, MEASURE_LINE_DASH, MEASURE_LINE_WIDTH, MEASURE_MAX, PALETTE, type Measurement } from "@/lib/mapTools";
import { groupTools } from "@/lib/toolGroups";
import { readAreaQueryView } from "@/lib/area/view";

import { parseKinds } from "@/lib/landmarkSearch";

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string, tenantName = "x", tenantType = "company"): M => ({ role, tenantId, tenantName, tenantType }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> = {}): Viewer =>
  ({ user: { id, accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;
const area = (raw: unknown): Area => { const r = normalizeArea(raw); if (!r.ok) throw new Error(r.error); return r.area; };

// Around Lokoja: Kano operator's bus at [6.74, 7.80]; Lagos operator's bus at [6.80, 7.85]; a third far away in Lagos.
const KANO_BUS: [number, number] = [6.74, 7.80], LAGOS_BUS: [number, number] = [6.80, 7.85], FAR: [number, number] = [3.38, 6.52];

describe("area shapes (pure)", () => {
  it("validates circles, polygons and buffered lines, and refuses bad input", () => {
    expect(normalizeArea({ kind: "circle", center: KANO_BUS, radiusM: 20_000 }).ok).toBe(true);
    const tiny = area({ kind: "circle", center: KANO_BUS, radiusM: 5 });
    expect(tiny.input.kind === "circle" && tiny.input.radiusM).toBeGreaterThanOrEqual(50); // clamped to the minimum
    expect(normalizeArea({ kind: "circle", center: [40, 50], radiusM: 1000 }).ok).toBe(false); // outside Nigeria
    expect(normalizeArea({ kind: "polygon", ring: [[6, 7], [7, 7]] }).ok).toBe(false);
    expect(normalizeArea({ kind: "polygon", ring: "select 1" }).ok).toBe(false);
    expect(normalizeArea({ kind: "sql", where: "1=1" }).ok).toBe(false);
    const l = area({ kind: "line", path: [[6.5, 7.8], [7.0, 7.8]] });
    expect(l.input.kind === "line" && l.input.bufferM).toBe(1000);
  });
  it("pointInArea matches circle, polygon and line buffer", () => {
    const c = area({ kind: "circle", center: KANO_BUS, radiusM: 10_000 });
    expect(pointInArea(c, LAGOS_BUS)).toBe(true);
    expect(pointInArea(c, FAR)).toBe(false);
    const p = area({ kind: "polygon", ring: [[6.7, 7.75], [6.78, 7.75], [6.78, 7.83], [6.7, 7.83]] });
    expect(pointInArea(p, KANO_BUS)).toBe(true);
    expect(pointInArea(p, LAGOS_BUS)).toBe(false);
    const l = area({ kind: "line", path: [[6.5, 7.80], [7.0, 7.80]], bufferM: 2000 });
    expect(pointInArea(l, KANO_BUS)).toBe(true);
    expect(pointInArea(l, LAGOS_BUS)).toBe(false); // ~5.5 km off the line
    expect(areaPolygons(l).length).toBeGreaterThan(1);
  });
});

describe("kept measurements and toolbar groups (pure)", () => {
  const m = (id: string, n = 2): Measurement => ({ id, kind: "line", pts: Array.from({ length: n }, (_, i) => [6 + i * 0.1, 7] as [number, number]) });
  it("several measurements stay, each removable, capped and validated on load", () => {
    let l: Measurement[] = [];
    l = addMeasurement(l, m("a")); l = addMeasurement(l, m("b", 3)); l = addMeasurement(l, m("bad", 1));
    expect(l.map((x) => x.id)).toEqual(["a", "b"]);
    expect(removeMeasurement(l, "a").map((x) => x.id)).toEqual(["b"]);
    expect(measurementValid({ kind: "area", pts: m("x", 2).pts })).toBe(false);
    expect(measurementLabel(m("a"))).toMatch(/km/);
    for (let i = 0; i < MEASURE_MAX + 5; i++) l = addMeasurement(l, m(`n${i}`));
    expect(l.length).toBe(MEASURE_MAX);
    expect(parseMeasurements([m("ok"), { id: "x", kind: "line", pts: [["a", 1]] }, "junk", null])).toHaveLength(1);
  });
  it("draws every kept measurement with a label, and the colours contrast with the map", () => {
    const fc = measureFeatures([m("a"), m("b", 3)], { kind: "line", pts: [[6, 8]], done: false }, [6.2, 8], "b");
    const labels = fc.features.filter((f) => f.properties?.label);
    // A length/area label on the stroke (for hover) and on the endpoint (the visible text).
    expect(labels.filter((f) => f.geometry.type === "LineString" || f.geometry.type === "Polygon").length).toBe(3);
    expect(labels.filter((f) => f.geometry.type === "Point").length).toBe(3);
    expect(fc.features.some((f) => f.properties?.id === "b" && f.properties?.sel === 1)).toBe(true);
    expect(fc.features.filter((f) => f.properties?.id === "a").every((f) => f.properties?.kind === "line" && !f.properties?.color)).toBe(true);
    const day = measureColors("light"), night = measureColors("dark");
    expect(day.line.toLowerCase()).toBe("#0b1220"); // dark on the day map
    expect(night.line.toLowerCase()).toBe("#ffffff"); // white on the night map
    expect(night.text.toLowerCase()).toBe("#ffffff");
    expect(night.halo.toLowerCase()).toBe("#07101f");
    expect(day.halo.toLowerCase()).toBe("#ffffff");
    expect(day.text.toLowerCase()).toBe("#0b1220");
    expect(MEASURE_LINE_WIDTH).toBe(1.5);
    expect([...MEASURE_LINE_DASH]).toEqual([3, 3]);
  });
  it("keeps a picker colour on area measurements and never applies it to distance lines", () => {
    const area: Measurement = { id: "ar", kind: "area", pts: [[6, 7], [6.1, 7], [6.1, 7.1]], color: "#4EA8FF" };
    const line: Measurement = { id: "ln", kind: "line", pts: [[6, 7], [6.2, 7]], color: "#4EA8FF" };
    const kept = addMeasurement(addMeasurement([], area), line);
    expect(kept.find((x) => x.id === "ar")?.color).toBe("#4EA8FF");
    expect(kept.find((x) => x.id === "ln")?.color).toBeUndefined();
    const fc = measureFeatures(kept, { kind: "area", pts: [[7, 8], [7.1, 8], [7.1, 8.1]], done: false, color: "#FF5A5F" }, null);
    const poly = fc.features.find((f) => f.properties?.id === "ar" && f.geometry.type === "Polygon");
    expect(poly?.properties?.color).toBe("#4EA8FF");
    expect(poly?.properties?.kind).toBe("area");
    const live = fc.features.find((f) => f.properties?.id === "__current" && f.geometry.type === "Polygon");
    expect(live?.properties?.color).toBe("#FF5A5F");
    const lineFeat = fc.features.find((f) => f.properties?.id === "ln" && f.geometry.type === "LineString");
    expect(lineFeat?.properties?.color).toBeUndefined();
    const day = measureColors("light"), night = measureColors("dark");
    expect(poly?.properties?.color).not.toBe(day.line);
    expect(poly?.properties?.color).not.toBe(night.line);
    expect(parseMeasurements([area])[0]?.color).toBe("#4EA8FF");
    expect(parseMeasurements([{ ...area, color: "red" }])[0]?.color).toBe(PALETTE[0]);
    expect(asHexColor("nope")).toBe(PALETTE[0]);
    expect(contrastInk("#E8EEF6").casing).toBe("#0B1220"); // pale snow needs a dark outline
    expect(contrastInk("#FF5A5F").casing).toBe("#FFFFFF");
  });
  it("groups tools only on short screens; one-tool groups stay plain buttons", () => {
    const all = ["select", "line", "circle", "polygon", "freehand", "text", "marker", "measure", "measure-area", "query", "nearest"];
    expect(groupTools(all, false)).toHaveLength(all.length);
    const g = groupTools(all, true);
    expect(g.map((x) => (x.type === "tool" ? x.tool : x.group))).toEqual(["select", "draw", "annotate", "measure", "analyse"]);
    expect(groupTools(["select", "measure", "line"], true).every((x) => x.type === "tool")).toBe(true);
  });
  it("parseKinds keeps only known landmark kinds", () => {
    expect(parseKinds("police,hospital,drop table,police")).toEqual(["police", "hospital"]);
  });
  it("query area overview defaults to the section list, and only 'cards' selects the grid", () => {
    expect(readAreaQueryView(null)).toBe("list");
    expect(readAreaQueryView("list")).toBe("list");
    expect(readAreaQueryView("cards")).toBe("cards");
    expect(readAreaQueryView("grid")).toBe("list");
  });
});

describe("DB: geometry filter, area query scoping and masking, query_metrics area, nearest landmark", () => {
  const t: Record<string, string> = {};
  const u: Record<string, string> = {};
  const trip: Record<string, string> = {};
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings, ai_chat_sessions restart identity cascade`);
    await db.execute(rawSql`delete from landmarks where name like 'MT %'`);
    invalidateSettings();
    for (const k of ["kano", "lagos"]) t[k] = (await db.insert(schema.tenants).values({ name: k === "kano" ? "Sabon Gari Motors" : "Ojota Express", slug: `mt-${k}`, type: "company" }).returning())[0]!.id;
    for (const k of ["super", "owner"]) u[k] = (await db.insert(schema.users).values({ username: `mt-${k}`, displayName: `Map ${k}`, passwordHash: "x", accountType: "staff", isSuperAdmin: k === "super" }).returning())[0]!.id;
    let n = 0;
    for (const [k, at] of [["kano", KANO_BUS], ["lagos", LAGOS_BUS], ["far", FAR]] as const) {
      const ten = t[k === "far" ? "kano" : k]!;
      const veh = (await db.insert(schema.vehicles).values({ tenantId: ten, plate: `MT-${++n}-AA`, seats: 18 }).returning())[0]!.id;
      const route = (await db.insert(schema.routes).values({ tenantId: ten, name: `MT ${k}`, origin: "Lokoja", destination: "Abuja", path: [[6.7, 7.8], [7.4, 9.0]], expectedMinutes: 240 }).returning())[0]!.id;
      trip[k] = (await db.insert(schema.trips).values({ tenantId: ten, routeId: route, vehicleId: veh, code: `MT-${n}`, scheduledAt: new Date(), departedAt: new Date(), status: "departed", lastLon: at[0], lastLat: at[1], lastFixAt: new Date() }).returning())[0]!.id;
      await db.insert(schema.passengers).values({ tripId: trip[k]!, seatNo: 1, nameEnc: encrypt("Ngozi Adaeze Okafor"), phoneEnc: encrypt("08031234567"), phoneHash: hmac("08031234567"), ninEnc: encrypt("12345678901"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("08039876543") });
    }
    await db.insert(schema.landmarks).values([
      { kind: "police", name: "MT Lokoja Police Division", lon: 6.745, lat: 7.805, reviewStatus: "approved" },
      { kind: "hospital", name: "MT Lokoja Federal Medical Centre", lon: 6.76, lat: 7.82, reviewStatus: "approved" },
      { kind: "fuel", name: "MT Pending Fuel", lon: 6.741, lat: 7.801, reviewStatus: "pending" },
    ]);
  });
  const sup = () => viewer(u.super!, [], { isSuperAdmin: true });
  const owner = () => viewer(u.owner!, [mem("owner_admin", t.kano!, "Sabon Gari Motors")]);
  const near = () => area({ kind: "circle", center: KANO_BUS, radiusM: 15_000, name: "Lokoja" });

  it("the SQL geometry filter agrees with pointInArea for every shape (all values bound)", async () => {
    const pts: [number, number][] = [KANO_BUS, LAGOS_BUS, FAR, [6.9, 7.8], [6.75, 7.9]];
    const shapes = [near(), area({ kind: "polygon", ring: [[6.7, 7.75], [6.78, 7.75], [6.78, 7.83], [6.7, 7.83]] }), area({ kind: "line", path: [[6.5, 7.8], [7.0, 7.8]], bufferM: 2000 })];
    for (const a of shapes) {
      for (const p of pts) {
        const [r] = await db.execute<{ ok: boolean }>(rawSql`select (${areaCond(a, rawSql`${p[0]}::float8`, rawSql`${p[1]}::float8`)}) as ok`);
        expect(r!.ok, `${a.label} ${p}`).toBe(pointInArea(a, p));
      }
    }
    const q = areaCond(shapes[1]!, rawSql`x`, rawSql`y`);
    const rendered = new PgDialect().sqlToQuery(q);
    expect(rendered.sql).not.toContain("6.78"); // coordinates are parameters, never spliced into the SQL text
    expect(rendered.params).toContain(6.78);
  });

  it("operator admin sees only their own fleet in the area; phone and NIN masked; private trips hidden; the listing is audited", async () => {
    const { queryArea } = await import("@/lib/area/query");
    const r = await queryArea(owner(), near());
    const veh = r.sections.find((s) => s.id === "vehicles")!;
    expect(veh.items.map((i) => i.id)).toEqual([trip.kano]);
    const pax = r.sections.find((s) => s.id === "passengers")!;
    expect(pax.items).toHaveLength(1);
    const text = JSON.stringify(r);
    expect(text).not.toContain("08031234567");
    expect(text).not.toContain("12345678901");
    expect(text).not.toContain("Ngozi Adaeze Okafor");
    expect(pax.items[0]!.sub).toMatch(/•••/);
    expect(r.hidden).toContain("private trips");
    expect(r.sections.find((s) => s.id === "private")).toBeUndefined();
    const logs = await db.select().from(schema.auditLog).where(rawSql`actor_user_id = ${u.owner!} and action = 'directory_search'`);
    expect(logs.length).toBe(1);
    expect(logs[0]!.reason).toMatch(/area query/);
  });

  it("super admin sees both operators in the area but not the far trip; counts-only context skips passengers", async () => {
    const { queryArea } = await import("@/lib/area/query");
    const r = await queryArea(sup(), near());
    expect(new Set(r.sections.find((s) => s.id === "vehicles")!.items.map((i) => i.id))).toEqual(new Set([trip.kano, trip.lagos]));
    expect(r.hidden).not.toContain("private trips");
    const lm = r.sections.find((s) => s.id === "landmarks")!;
    expect(lm.items.map((i) => i.title).join()).not.toContain("Pending Fuel");
    const before = (await db.select().from(schema.auditLog).where(rawSql`actor_user_id = ${u.super!}`)).length;
    const r2 = await queryArea(sup(), near(), { withPassengers: false });
    expect(r2.sections.find((s) => s.id === "passengers")?.items ?? []).toHaveLength(0);
    expect((await db.select().from(schema.auditLog).where(rawSql`actor_user_id = ${u.super!}`)).length).toBe(before);
  });

  it("query_metrics with an area counts only inside it and only within scope; places with no position are refused", async () => {
    const { runTool } = await import("@/lib/ai/copilotTools");
    const a = near();
    const s = await runTool(sup(), "query_metrics", { entity: "trips", measure: "count" } as Record<string, unknown>, { area: a });
    const o = await runTool(owner(), "query_metrics", { entity: "trips", measure: "count" } as Record<string, unknown>, { area: a });
    expect(s.summary).toMatch(/\b2\b/);
    expect(o.summary).toMatch(/\b1\b/);
    const lm = await runTool(sup(), "query_metrics", { entity: "landmarks", measure: "count", groupBy: "kind" }, { area: a });
    expect(lm.summary.toLowerCase()).toMatch(/police/);
    const st = await runTool(sup(), "query_metrics", { entity: "settlements", measure: "gross" }, { area: a });
    expect(st.summary).toMatch(/aren't tied to a place/);
    // The model cannot smuggle an area (or SQL) in through the arguments.
    const smuggled = await runTool(owner(), "query_metrics", { entity: "trips", measure: "count", area: { where: "1=1" } } as Record<string, unknown>);
    expect(smuggled.summary).toMatch(/\b2\b/); // owner's whole fleet (2 trips), area ignored
  });

  it("nearest landmark: ordered by distance, kind filter, approved only; autosuggest by name", async () => {
    const { nearestLandmarksTo, searchLandmarks } = await import("@/lib/landmarkSearch");
    const hits = (await nearestLandmarksTo(KANO_BUS, { limit: 20, maxKm: 10 })).filter((h) => h.name.startsWith("MT "));
    expect(hits.map((h) => h.name)).toEqual(["MT Lokoja Police Division", "MT Lokoja Federal Medical Centre"]);
    expect(hits[0]!.distanceM!).toBeLessThan(hits[1]!.distanceM!);
    expect(hits[0]!.distanceM!).toBeGreaterThan(500);
    const hosp = (await nearestLandmarksTo(KANO_BUS, { kinds: ["hospital"], limit: 5, maxKm: 10 })).filter((h) => h.name.startsWith("MT "));
    expect(hosp.map((h) => h.kind)).toEqual(["hospital"]);
    const sug = await searchLandmarks("MT Lokoja Fed", { near: KANO_BUS });
    expect(sug[0]?.name).toBe("MT Lokoja Federal Medical Centre");
    expect((await searchLandmarks("MT Pending", {})).length).toBe(0);
  });
});
