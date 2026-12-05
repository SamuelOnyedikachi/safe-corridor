/**
 * Query area on map overlays: geofences, advisories, risk zones, hotspots, route corridors, park radii and districts
 * resolve to their real geometry (circles stay circles, corridors keep their buffer, advisories are a union), the SQL
 * filter agrees with pointInArea for multi-part areas, and resolution respects the viewer's scope.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { areaFeatures, normalizeArea, pointInArea, type Area } from "@/lib/area/geometry";
import { areaCond } from "@/lib/area/sql";
import { getArea } from "@/lib/areas";
import { ADVISORY_LINE_M, ADVISORY_POINT_M, advisoryArea, boundaryArea, corridorArea, geofenceArea, overlayForLayer, overlayTitle, parkArea, polygonArea } from "@/lib/area/overlayShapes";

const ok = (raw: unknown): Area => { const r = normalizeArea(raw); if (!r.ok) throw new Error(r.error); return r.area; };
type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string): M => ({ role, tenantId, tenantName: "x", tenantType: "company" }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> = {}): Viewer => ({ user: { id, accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

describe("overlay geometry (pure)", () => {
  it("a circular geofence stays a circle; a polygon geofence keeps its ring; the header names the overlay", () => {
    const c = geofenceArea({ name: "Okene–Lokoja night restriction", shape: "circle", ring: [], centerLon: 6.74, centerLat: 7.8, radiusM: 4000 })!;
    expect(c).toEqual({ kind: "circle", center: [6.74, 7.8], radiusM: 4000, name: "Geofence: Okene–Lokoja night restriction" });
    const p = geofenceArea({ name: "Yard", shape: "polygon", ring: [[6.7, 7.7], [6.8, 7.7], [6.8, 7.8], [6.7, 7.7]], centerLon: 0, centerLat: 0, radiusM: null })!;
    expect(p.kind).toBe("polygon");
    expect(p.kind === "polygon" && p.ring.length).toBe(3); // closing point dropped
    expect(overlayTitle("geofence", "x".repeat(200)).length).toBeLessThanOrEqual(80);
  });
  it("an advisory is the union of its areas, roads (buffered) and points (circles)", () => {
    const a = advisoryArea({ title: "Flooded road", centerLon: 6.7, centerLat: 7.8, shapes: { features: [
      { geometry: { type: "Polygon", coordinates: [[[6.7, 7.7], [6.8, 7.7], [6.8, 7.8], [6.7, 7.7]]] } },
      { geometry: { type: "LineString", coordinates: [[6.6, 7.6], [6.9, 7.6]] } },
      { geometry: { type: "Point", coordinates: [7.0, 8.0] } },
    ] } })!;
    expect(a.kind).toBe("multi");
    if (a.kind !== "multi") return;
    expect(a.parts.map((x) => x.kind)).toEqual(["polygon", "line", "circle"]);
    expect(a.parts[1]).toMatchObject({ bufferM: ADVISORY_LINE_M });
    expect(a.parts[2]).toMatchObject({ radiusM: ADVISORY_POINT_M });
    expect(a.name).toBe("Advisory: Flooded road");
    // A single-shape advisory is just that shape.
    expect(advisoryArea({ title: "Pin", centerLon: 6.7, centerLat: 7.8, shapes: null })).toMatchObject({ kind: "circle", center: [6.7, 7.8] });
  });
  it("a route corridor is its path with its own buffer; a park is its radius; risk zones and hotspots are polygons", () => {
    expect(corridorArea({ name: "Lokoja–Abuja", path: [[6.7, 7.8], [7.4, 9.0]], bufferM: 1500 })).toEqual({ kind: "line", path: [[6.7, 7.8], [7.4, 9.0]], bufferM: 1500, name: "Corridor: Lokoja–Abuja" });
    expect(parkArea({ name: "Garrison", lon: 7, lat: 4.8, radiusM: 300 })).toEqual({ kind: "circle", center: [7, 4.8], radiusM: 300, name: "Park: Garrison" });
    expect(polygonArea("risk_zone", "Okene bend", [[6.7, 7.7], [6.8, 7.7], [6.8, 7.8]])).toMatchObject({ kind: "polygon", name: "Risk zone: Okene bend" });
    expect(polygonArea("hotspot", "H", [[6.7, 7.7], [6.8, 7.7]])).toBeNull();
  });
  it("a senatorial district resolves from the bundled boundaries, small enough for an area", () => {
    const b = getArea("SD:NG02303")!;
    const a = boundaryArea(b)!;
    expect(a.name).toBe("Senatorial district: Kogi West");
    const n = ok(a);
    expect(n.label).toBe("Senatorial district: Kogi West");
    expect(n.input.kind === "polygon" && n.input.ring.length).toBeLessThanOrEqual(2000);
  });
  it("multi areas: pointInArea is the union, circles exact, features for drawing carry the line buffer", () => {
    const m = ok({ kind: "multi", name: "U", parts: [{ kind: "circle", center: [6.74, 7.8], radiusM: 1000 }, { kind: "line", path: [[7.0, 8.0], [7.2, 8.0]], bufferM: 500 }] });
    expect(pointInArea(m, [6.74, 7.805])).toBe(true);
    expect(pointInArea(m, [6.74, 7.82])).toBe(false); // ~2.2 km away: outside the 1 km circle even though inside its box
    expect(pointInArea(m, [7.1, 8.003])).toBe(true);
    expect(pointInArea(m, [7.1, 8.02])).toBe(false);
    const f = areaFeatures(m);
    expect(f.map((x) => x.geometry.type)).toEqual(["Polygon", "LineString"]);
    expect(f[1]!.properties).toMatchObject({ bufferM: 500 });
    expect(normalizeArea({ kind: "multi", parts: [] }).ok).toBe(false);
  });
  it("map clicks map layers to overlays (and ignore anything else)", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(overlayForLayer("sc-gf-fill", { id })).toEqual({ type: "geofence", id });
    expect(overlayForLayer("sc-adv-road", { id })).toEqual({ type: "advisory", id });
    expect(overlayForLayer("sc-corridor-fill", { id })).toEqual({ type: "risk_zone", id });
    expect(overlayForLayer("sc-parks", { id })).toEqual({ type: "park", id });
    expect(overlayForLayer("sc-routes", { id })).toEqual({ type: "corridor", id });
    expect(overlayForLayer("sc-parks", { id: "Garrison" })).toBeNull();
    expect(overlayForLayer("sc-veh", { id })).toBeNull();
  });
});

describe("DB: overlay resolution, scope, SQL agreement", () => {
  const t: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let userId = "";
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`delete from tenants where slug like 'ao-%'`);
    await db.execute(rawSql`delete from geofences where name like 'AO %'`);
    for (const k of ["a", "b"]) t[k] = (await db.insert(schema.tenants).values({ name: `AO ${k}`, slug: `ao-${k}`, type: "company" }).returning())[0]!.id;
    userId = (await db.insert(schema.users).values({ username: `ao-${Date.now()}`, displayName: "AO", passwordHash: "x", accountType: "staff" }).returning())[0]!.id;
    const gf = (tenantId: string | null, name: string, shape: "circle" | "polygon") => db.insert(schema.geofences).values({
      tenantId, name, kind: "no_go", shape, ring: [[6.7, 7.7], [6.8, 7.7], [6.8, 7.8]], centerLon: 6.74, centerLat: 7.8, radiusM: shape === "circle" ? 3000 : null,
      bbox: [6.7, 7.7, 6.8, 7.8], geojson: "{}",
    }).returning().then((r) => r[0]!.id);
    ids.own = await gf(t.a!, "AO own circle", "circle");
    ids.other = await gf(t.b!, "AO other", "polygon");
    ids.platform = await gf(null, "AO platform", "polygon");
    ids.route = (await db.insert(schema.routes).values({ tenantId: t.b!, name: "AO route", origin: "A", destination: "B", path: [[6.7, 7.8], [7.4, 9.0]], bufferM: 1200, expectedMinutes: 60 }).returning())[0]!.id;
  });
  const owner = () => viewer(userId, [mem("owner_admin", t.a!)]);
  const sup = () => viewer(userId, [], { isSuperAdmin: true });

  it("geofences: own and platform zones resolve (circle stays a circle); another operator's zone does not", async () => {
    const { resolveOverlay } = await import("@/lib/area/overlays");
    const own = await resolveOverlay(owner(), { type: "geofence", id: ids.own! });
    expect(own.ok && own.input).toMatchObject({ kind: "circle", radiusM: 3000, name: "Geofence: AO own circle" });
    expect((await resolveOverlay(owner(), { type: "geofence", id: ids.platform! })).ok).toBe(true);
    expect(await resolveOverlay(owner(), { type: "geofence", id: ids.other! })).toMatchObject({ ok: false, status: 404 });
    expect((await resolveOverlay(sup(), { type: "geofence", id: ids.other! })).ok).toBe(true);
  });
  it("route corridors follow operator scope; districts are public; hotspots need a reviewer role; bad ids are refused", async () => {
    const { resolveOverlay, listOverlays } = await import("@/lib/area/overlays");
    expect((await resolveOverlay(owner(), { type: "corridor", id: ids.route! })).ok).toBe(false);
    const r = await resolveOverlay(sup(), { type: "corridor", id: ids.route! });
    expect(r.ok && r.input).toMatchObject({ kind: "line", bufferM: 1200 });
    expect((await resolveOverlay(owner(), { type: "boundary", id: "SD:NG02303" })).ok).toBe(true);
    expect((await resolveOverlay(owner(), { type: "hotspot", id: ids.route! })).ok).toBe(false);
    expect((await resolveOverlay(owner(), { type: "geofence", id: "1 or 1=1" })).ok).toBe(false);
    const hits = await listOverlays(owner(), "AO");
    expect(hits.some((h) => h.id === ids.own)).toBe(true);
    expect(hits.some((h) => h.id === ids.other)).toBe(false);
    expect(hits.some((h) => h.id === ids.route)).toBe(false);
  });
  it("the SQL filter agrees with pointInArea for a multi-part area (circle exact)", async () => {
    const m = ok(advisoryArea({ title: "U", centerLon: 0, centerLat: 0, shapes: { features: [
      { geometry: { type: "Point", coordinates: [6.74, 7.8] } }, { geometry: { type: "LineString", coordinates: [[7.0, 8.0], [7.2, 8.0]] } },
    ] } }));
    for (const p of [[6.74, 7.802], [6.74, 7.81], [7.1, 8.001], [7.1, 8.01], [3.3, 6.5]] as [number, number][]) {
      const [row] = await db.execute<{ ok: boolean }>(rawSql`select (${areaCond(m, rawSql`${p[0]}::float8`, rawSql`${p[1]}::float8`)}) as ok`);
      expect(row!.ok, String(p)).toBe(pointInArea(m, p));
    }
  });
  it("query_metrics and the area query accept an overlay's geometry (zone events inside it are counted)", async () => {
    const { resolveOverlay } = await import("@/lib/area/overlays");
    const { queryArea } = await import("@/lib/area/query");
    const { runMetrics } = await import("@/lib/ai/metricsQuery");
    const r = await resolveOverlay(sup(), { type: "geofence", id: ids.own! });
    if (!r.ok) throw new Error("resolve");
    const a = ok(r.input);
    const res = await queryArea(sup(), a, { withPassengers: false });
    expect(res.area.label).toBe("Geofence: AO own circle");
    expect(res.area.input).toMatchObject({ kind: "circle" });
    expect(res.sections.some((s) => s.id === "zones")).toBe(true);
    const m = await runMetrics(sup(), { entity: "zone_events", measure: "count", period: "all", filters: {}, area: a } as never);
    expect(m.ok).toBe(true);
  });
});
