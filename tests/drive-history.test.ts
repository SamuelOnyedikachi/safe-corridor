/** Driving between updates (browser maths) and the history that feeds it (worker side). */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq, sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { advanceDemo, advanceWalkthrough, switchSimulation } from "@/lib/demo";
import { haversineM, pointAlong, type LngLat } from "@/lib/geo";
import { SNAP_M, clampDur, moving, plan, step } from "@/lib/map/drive";

const ROAD: LngLat[] = [[3.0, 6.0], [3.5, 6.0], [3.5, 6.5], [4.0, 6.5]];

describe("driving between updates", () => {
  it("a first sighting is placed, not animated", () => {
    const s = plan(undefined, { id: "a", lon: 3.1, lat: 6.0, path: ROAD }, 0, 10_000);
    expect(s.shown).toEqual([3.1, 6.0]);
    expect(moving(s, 1)).toBe(false);
  });

  it("follows the road around a corner instead of cutting across", () => {
    const a = plan(undefined, { id: "a", lon: 3.4, lat: 6.0, path: ROAD }, 0, 10_000);
    const s = plan(a, { id: "a", lon: 3.5, lat: 6.2, path: ROAD }, 0, 10_000);
    expect(s.path).toBeTruthy();
    step(s, 5_000); // half way in time
    const mid = s.shown;
    // The straight line would pass through (3.45, 6.1); the road goes via the corner (3.5, 6.0).
    const straight: LngLat = [3.45, 6.1];
    expect(haversineM(mid, straight)).toBeGreaterThan(3_000);
    expect(step(s, 10_000)).toBe(true);
    expect(s.shown).toEqual([3.5, 6.2]);
  });

  it("without a road it glides in a straight line, at a steady pace", () => {
    const a = plan(undefined, { id: "a", lon: 3.0, lat: 6.0 }, 0, 10_000);
    const s = plan(a, { id: "a", lon: 3.2, lat: 6.0 }, 0, 10_000);
    step(s, 2_500); expect(s.shown[0]).toBeCloseTo(3.05, 5);
    step(s, 5_000); expect(s.shown[0]).toBeCloseTo(3.1, 5);
    expect(s.heading).not.toBeNull();
  });

  it("only a huge gap (a new trip or reroute) snaps; a normal gap is driven", () => {
    const a = plan(undefined, { id: "a", lon: 3.0, lat: 6.0 }, 0, 10_000);
    const near = plan(a, { id: "a", lon: 3.1, lat: 6.0 }, 0, 10_000); // about 11 km
    expect(moving(near, 1)).toBe(true);
    const far = plan(a, { id: "a", lon: 3.0 + (SNAP_M / 111_000) * 2, lat: 6.0 }, 0, 10_000);
    expect(far.shown).toEqual(far.to);
  });

  it("starts the next drive from where the vehicle is drawn, so nothing jumps back", () => {
    const a = plan(undefined, { id: "a", lon: 3.0, lat: 6.0 }, 0, 10_000);
    const s = plan(a, { id: "a", lon: 3.2, lat: 6.0 }, 0, 10_000);
    step(s, 5_000);
    const here = s.shown;
    const s2 = plan(s, { id: "a", lon: 3.3, lat: 6.0 }, 5_000, 10_000);
    expect(s2.shown).toEqual(here);
  });

  it("the drive lasts about as long as the gap between updates, within limits", () => {
    expect(clampDur(100)).toBe(2_000);
    expect(clampDur(9_000)).toBe(9_000);
    expect(clampDur(120_000)).toBe(14_000);
    expect(clampDur(null)).toBe(10_000);
  });
});

describe("history that feeds the driving", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`);
    await db.delete(schema.riskCorridors); await db.delete(schema.landmarks); await db.delete(schema.advisories);
  });

  const count = async (where = rawSql`true`) => Number((await db.execute<{ n: number }>(rawSql`select count(*)::int as n from positions where ${where}`))[0].n);

  it("while someone watches every tick writes a position per moving vehicle; unwatched ticks are thinned", async () => {
    await switchSimulation(true);
    const base = await count();
    const t0 = Date.now() + 10 * 60_000;
    await advanceDemo(new Date(t0), { watched: true });
    const a = await count(); expect(a).toBeGreaterThan(base);
    await advanceDemo(new Date(t0 + 10_000), { watched: true });
    const b = await count(); expect(b - a).toBeGreaterThan(20); // written again 10 s later
    await advanceDemo(new Date(t0 + 20_000), { watched: false });
    expect(await count()).toBe(b); // unwatched: within 30 s of the last write, nothing new
    await advanceDemo(new Date(t0 + 60_000), { watched: false });
    expect(await count()).toBeGreaterThan(b);
  }, 120000);

  it("walkthrough trips drive on over time and record it; a trip with an open alarm stays put", async () => {
    const [ten] = await db.insert(schema.tenants).values({ name: "Garden City Motors", slug: "sc-demo-lines", type: "company", isDemo: true }).returning();
    const path = ROAD.concat([[4.5, 6.5], [5.0, 7.0]]);
    const [route] = await db.insert(schema.routes).values({ tenantId: ten.id, name: "A – B", origin: "A", destination: "B", path, expectedMinutes: 600, bufferM: 3000, source: "waypoints" }).returning();
    const [v1, v2] = await db.insert(schema.vehicles).values([{ tenantId: ten.id, plate: "RSH-517-XA", model: "Bus", seats: 14 }, { tenantId: ten.id, plate: "RSH-518-XA", model: "Bus", seats: 14 }]).returning();
    const start = pointAlong(path, 0.5);
    const now = Date.now();
    const mk = (vehicleId: string, code: string) => db.insert(schema.trips).values({ tenantId: ten.id, routeId: route.id, vehicleId, code, status: "departed", scheduledAt: new Date(now - 3_600_000), departedAt: new Date(now - 3_600_000), lastLat: start[1], lastLon: start[0], lastFixAt: new Date(now - 60_000), progress: 0.5 }).returning();
    const [t1] = await mk(v1.id, "SC-WT001"); const [t2] = await mk(v2.id, "SC-WT002");
    await db.insert(schema.incidents).values({ tenantId: ten.id, tripId: t2.id, vehicleId: v2.id, trigger: "panic", severity: "high", status: "open", owningRoom: "operator", ackDeadline: new Date(now + 60_000), lat: start[1], lon: start[0] });
    const moved = await advanceWalkthrough(new Date(now), { watched: true });
    expect(moved).toBe(1);
    const [a] = await db.select().from(schema.trips).where(eq(schema.trips.id, t1.id));
    const [b] = await db.select().from(schema.trips).where(eq(schema.trips.id, t2.id));
    expect(a.progress!).toBeGreaterThan(0.5);
    expect(b.progress).toBe(0.5);
    expect(await count(rawSql`trip_id = ${t1.id}::uuid`)).toBe(1);
    expect(await count(rawSql`trip_id = ${t2.id}::uuid and speed_kph = 0`)).toBe(1);
    await advanceWalkthrough(new Date(now + 10_000), { watched: true });
    expect(await count(rawSql`trip_id = ${t1.id}::uuid`)).toBe(2);
    // The scenario never runs off the end of its route.
    await db.update(schema.trips).set({ progress: 0.85, lastFixAt: new Date(now) }).where(eq(schema.trips.id, t1.id));
    await advanceWalkthrough(new Date(now + 20_000), { watched: true });
    const [c] = await db.select().from(schema.trips).where(eq(schema.trips.id, t1.id));
    expect(c.progress!).toBeLessThanOrEqual(0.85);
  }, 60000);
});
