import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { cleanTrail, detour, deviationSegments, replayTrail, snapTrail } from "@/lib/trail";
import { polygonAreaM2, nearestOnPath, type LngLat } from "@/lib/geo";
import { commit, deleteVertex, fromGeoJSON, handlesFor, history, insertVertex, moveVertex, redo, toGeoJSON, undo, finishFreehand, measureLine, type TFeature } from "@/lib/mapTools";
import { areaAt, getArea, searchAreas } from "@/lib/areas";
import { cleanShapes, nearestLandmarks, publicAdvisory } from "@/lib/advisories";
import { parseLandmarks } from "@/lib/landmarks";
import { invalidateFeed, mapFeed } from "@/lib/liveMap";

const road: LngLat[] = [[3.0, 7.0], [3.1, 7.0], [3.2, 7.0]]; // ~22 km due east
const t0 = Date.parse("2026-12-01T10:00:00Z");
const at = (s: number) => new Date(t0 + s * 1000);

describe("trail cleaning, snapping and deviation (our own code)", () => {
  it("drops out-of-order, duplicate and impossible-speed fixes", () => {
    const pts = [
      { at: at(0), lon: 3.0, lat: 7.0 }, { at: at(60), lon: 3.01, lat: 7.0 },
      { at: at(60), lon: 3.01, lat: 7.0 }, // duplicate
      { at: at(30), lon: 3.005, lat: 7.0 }, // out of order
      { at: at(90), lon: 4.5, lat: 7.0 }, // ~165 km in 30 s
      { at: at(120), lon: 3.02, lat: 7.0 },
    ];
    const c = cleanTrail(pts);
    expect(c.map((p) => p.lon)).toEqual([3.0, 3.005, 3.01, 3.02]); // sorted by time, duplicate and 165 km jump dropped
  });
  it("snaps on-route fixes to the road and keeps off-route ones raw", () => {
    const s = snapTrail([{ at: at(0), lon: 3.05, lat: 7.002 }, { at: at(60), lon: 3.1, lat: 7.05 }], road, 500);
    expect(s[0].snapped).toBe(true); expect(s[0].lat).toBeCloseTo(7.0, 5);
    expect(s[1].snapped).toBe(false); expect(s[1].offM).toBeGreaterThan(5000);
  });
  it("needs two fixes over a minute before calling it a detour", () => {
    const off = (s: number) => ({ at: at(s), lon: 3.1, lat: 7.05 });
    expect(detour([{ at: at(0), lon: 3.05, lat: 7.0 }, off(30)], road, 1000).onDetour).toBe(false);
    expect(detour([off(0), off(30)], road, 1000).onDetour).toBe(false); // under a minute
    expect(detour([off(0), off(70)], road, 1000).onDetour).toBe(true);
    expect(detour([off(0), off(70), { at: at(500), lon: 3.15, lat: 7.0 }], road, 1000).onDetour).toBe(false); // back on the road
  });
  it("groups off-route stretches into segments for the replay", () => {
    const pts = [0, 600, 1200, 1800, 2400].map((s, i) => ({ at: at(s), lon: 3.0 + i * 0.02, lat: i === 2 || i === 3 ? 7.03 : 7.0 }));
    const segs = deviationSegments(pts, road, 1000);
    expect(segs).toHaveLength(1); expect(segs[0].points).toHaveLength(2);
    const r = replayTrail(pts, road, 1000);
    expect(r.points).toHaveLength(5); expect(r.segments).toHaveLength(1);
  });
  it("measures areas and nearest points on a path", () => {
    const sq: LngLat[] = [[3, 7], [3.01, 7], [3.01, 7.01], [3, 7.01]];
    expect(polygonAreaM2(sq) / 1e6).toBeGreaterThan(1.2); expect(polygonAreaM2(sq) / 1e6).toBeLessThan(1.25);
    const n = nearestOnPath([3.05, 7.01], road);
    expect(n.point[0]).toBeCloseTo(3.05, 5); expect(n.distanceM).toBeGreaterThan(1000); expect(n.distanceM).toBeLessThan(1200);
  });
});

describe("map toolkit model", () => {
  const f: TFeature = { id: "a", kind: "polygon", coords: [[3, 7], [3.1, 7], [3.1, 7.1]], color: "#FF5A5F", text: "Zone" };
  it("round-trips GeoJSON and reads Multi* and foreign files", () => {
    const g = toGeoJSON([f, { id: "b", kind: "marker", coords: [[3, 7]], color: "#F59E3B", marker: "fence" }, { id: "c", kind: "text", coords: [[3.2, 7]], color: "#E8EEF6", text: "Hi" }]);
    expect((g.features[0].geometry as GeoJSON.Polygon).coordinates[0]).toHaveLength(4); // closed ring
    const back = fromGeoJSON(g).features;
    expect(back.map((x) => x.kind)).toEqual(["polygon", "marker", "text"]);
    expect(back[1].marker).toBe("fence"); expect(back[2].text).toBe("Hi");
    const multi = fromGeoJSON({ type: "MultiLineString", coordinates: [[[3, 7], [3.1, 7]], [[3, 8], [3.1, 8]]] });
    expect(multi.features).toHaveLength(2);
    expect(fromGeoJSON({ type: "FeatureCollection", features: [{ type: "Feature", geometry: null, properties: {} }] }).skipped).toBe(1);
  });
  it("undo and redo whole steps", () => {
    let h = history([]);
    h = commit(h, [f]); h = commit(h, moveVertex(h.present, "a", 0, [2.9, 6.9]));
    expect(h.present[0].coords[0]).toEqual([2.9, 6.9]);
    h = undo(h); expect(h.present[0].coords[0]).toEqual([3, 7]);
    h = undo(h); expect(h.present).toHaveLength(0);
    h = redo(h); h = redo(h); expect(h.present[0].coords[0]).toEqual([2.9, 6.9]);
  });
  it("inserts and deletes vertices but never below a valid shape", () => {
    const ins = insertVertex([f], "a", 0, [3.05, 6.99]);
    expect(ins[0].coords).toHaveLength(4); expect(ins[0].coords[1]).toEqual([3.05, 6.99]);
    expect(deleteVertex([f], "a", 0)[0].coords).toHaveLength(3); // polygon keeps 3 corners
  });
  it("thins freehand strokes and measures lines", () => {
    const stroke: LngLat[] = Array.from({ length: 200 }, (_, i) => [3 + i * 0.0001, 7] as LngLat);
    expect(finishFreehand(stroke).length).toBeLessThan(10);
    expect(measureLine([[3, 7], [3.1, 7]]) / 1000).toBeCloseTo(11.04, 1);
  });
  it("builds vertex and midpoint handles, and hides them when zoomed out or small on screen", () => {
    const poly: TFeature = { id: "a", kind: "polygon", coords: [[3, 7], [3.1, 7], [3.1, 7.1], [3, 7.1]], color: "#FF5A5F" };
    const all = handlesFor(poly);
    expect(all.features.filter((x) => x.properties?.mid === 0)).toHaveLength(4);
    expect(all.features.filter((x) => x.properties?.mid === 1)).toHaveLength(4);
    expect(handlesFor(undefined).features).toHaveLength(0);
    expect(handlesFor(poly, { zoom: 8 }).features).toHaveLength(0);
    expect(handlesFor(poly, { zoom: 9 }).features.length).toBeGreaterThan(0);
    // A single marker is still editable when zoomed out.
    expect(handlesFor({ id: "p", kind: "marker", coords: [[3, 7]], color: "#F59E3B", marker: "pin" }, { zoom: 5 }).features).toHaveLength(1);
    const tiny = (p: LngLat) => ({ x: (p[0] - 3) * 200, y: (p[1] - 7) * 200 }); // 20 px box
    expect(handlesFor(poly, { zoom: 14, project: tiny }).features).toHaveLength(0);
    const ring: LngLat[] = Array.from({ length: 80 }, (_, i) => {
      const t = (i / 80) * Math.PI * 2;
      return [3 + Math.cos(t) * 0.05, 7 + Math.sin(t) * 0.05];
    });
    const proj = (p: LngLat) => ({ x: (p[0] - 3) * 2000, y: (p[1] - 7) * 2000 }); // 200 px across, vertices ~8 px apart
    const thinned = handlesFor({ id: "r", kind: "polygon", coords: ring, color: "#FF5A5F" }, { zoom: 11, project: proj });
    const verts = thinned.features.filter((x) => x.properties?.mid === 0);
    expect(verts.length).toBeGreaterThan(8);
    expect(verts.length).toBeLessThan(80);
    expect(thinned.features.filter((x) => x.properties?.mid === 1).length).toBeLessThan(verts.length);
  });
});

describe("offline areas (OCHA COD-AB)", () => {
  it("finds states, LGAs and towns by name", () => {
    expect(searchAreas("Kogi")[0]).toMatchObject({ level: "state", name: "Kogi" });
    const lok = searchAreas("Lokoja");
    expect(lok.some((h) => h.level === "lga")).toBe(true);
    expect(searchAreas("Ikeja").some((h) => h.level === "lga" && h.state === "Lagos")).toBe(true);
    expect(searchAreas("x")).toHaveLength(0);
  });
  it("returns a polygon for an area and a circle for a town", () => {
    const kogi = getArea(searchAreas("Kogi")[0].id)!;
    expect(kogi.ring.length).toBeGreaterThan(20);
    expect(polygonAreaM2(kogi.ring) / 1e6).toBeGreaterThan(20000); // Kogi is ~29,800 km²
    const town = searchAreas("Lokoja").find((h) => h.level === "town");
    if (town) { const c = getArea(town.id, 5)!; expect(c.ring).toHaveLength(24); expect(c.note).toMatch(/5 km/); }
    expect(areaAt([6.74, 7.8]).state).toBe("Kogi");
  });
});

describe("advisory shapes and landmark imports", () => {
  it("keeps only valid shapes inside Nigeria and whitelisted properties", () => {
    const s = cleanShapes({ type: "FeatureCollection", features: [
      { type: "Feature", geometry: { type: "Point", coordinates: [6.7, 7.8] }, properties: { color: "#FF0000", onclick: "x", text: "a".repeat(200) } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-0.1, 51.5] }, properties: {} }, // London
      { type: "Feature", geometry: { type: "LineString", coordinates: [[6.7, 7.8]] }, properties: {} }, // too short
    ] })!;
    expect(s.features).toHaveLength(1);
    expect(s.features[0].properties).not.toHaveProperty("onclick");
    expect(s.features[0].properties.text).toHaveLength(80);
    expect(cleanShapes({ type: "FeatureCollection", features: [] })).toBeNull();
  });
  it("gives the public a point rounded to about 2 km", () => {
    const p = publicAdvisory({ id: "x", kind: "flood", title: "Flood", severity: "medium", centerLon: 6.7391, centerLat: 7.8013, area: "Lokoja", expiresAt: null } as never);
    expect(p.center).toEqual([6.74, 7.8]);
    expect(p).not.toHaveProperty("shapes"); expect(p).not.toHaveProperty("details");
  });
  it("parses CSV and GeoJSON landmark files and skips bad rows", () => {
    const csv = 'name,amenity,lat,lon,state\n"Police, Lokoja",police,7.80,6.74,Kogi\nClinic,clinic,7.81,6.75,\nNowhere,police,51.5,-0.1,\nNo type,,7.8,6.7,';
    const r = parseLandmarks(csv);
    expect(r.rows.map((x) => x.kind)).toEqual(["police", "health"]); expect(r.rows[0].name).toBe("Police, Lokoja"); expect(r.skipped).toBe(2);
    const g = parseLandmarks(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [6.74, 7.8] }, properties: { name: "Fuel X", amenity: "fuel" } }] }));
    expect(g.rows[0]).toMatchObject({ kind: "fuel", lat: 7.8, lon: 6.74 });
    expect(() => parseLandmarks("a,b\n1,2")).toThrow(/name, lat and lon/);
  });
});

describe("advisories and landmarks in the database", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate advisories, landmarks restart identity cascade`);
  });
  afterAll(async () => { await db.execute(rawSql`truncate advisories, landmarks cascade`); await sql.end(); });

  it("shows live advisories to the public coarsely, hides staff-only and expired ones", async () => {
    const shapes = cleanShapes({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: [[6.73, 7.79], [6.75, 7.81]] }, properties: {} }] })!;
    await db.insert(schema.advisories).values([
      { kind: "closure", title: "Bridge closed", details: "secret detail", severity: "high", shapes, centerLon: 6.7391, centerLat: 7.8013, area: "Lokoja", isPublic: true },
      { kind: "security", title: "Staff only", severity: "high", shapes, centerLon: 6.74, centerLat: 7.8, isPublic: false },
      { kind: "flood", title: "Old flood", severity: "low", shapes, centerLon: 6.74, centerLat: 7.8, expiresAt: new Date(Date.now() - 60_000) },
    ]);
    invalidateFeed();
    const pub = await mapFeed(null);
    const road = pub.advisories.filter((a) => a.kind !== "zone");
    expect(road.map((a) => a.name)).toEqual(["Bridge closed"]);
    expect(road[0].center).toEqual([6.74, 7.8]); expect(road[0].shapes).toBeNull(); expect(road[0].notes).toBeNull();
    expect(JSON.stringify(pub)).not.toMatch(/secret detail|6\.7391/);
  });
  it("finds the nearest landmarks per kind", async () => {
    await db.insert(schema.landmarks).values([
      { kind: "police", name: "Near police", lat: 7.81, lon: 6.74 }, { kind: "police", name: "Far police", lat: 8.3, lon: 6.74 },
      { kind: "hospital", name: "Hidden hospital", lat: 7.8, lon: 6.74, active: false }, { kind: "fuel", name: "Very far", lat: 12, lon: 8.5 },
    ]);
    const n = await nearestLandmarks([6.74, 7.8], { perKind: 2, maxKm: 100 });
    expect(n.police.map((l) => l.name)).toEqual(["Near police", "Far police"]);
    expect(n.police[0].distanceM).toBeLessThan(1500);
    expect(n.hospital).toHaveLength(0); expect(n.fuel).toHaveLength(0);
  });
});
