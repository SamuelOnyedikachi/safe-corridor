/** Idle load: the worker does cheap, bounded work with nobody watching, and the simulation still moves trips correctly. */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq, inArray, sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { advanceDemo, demoTenantIds, switchSimulation } from "@/lib/demo";
import { runOverdue } from "@/lib/incidents";
import { runRuleTick } from "@/lib/ingest";
import { routePaths } from "@/lib/routePaths";
import { hasRealWork, isWatched, touchWatch } from "@/lib/watch";

const TRUNC = rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`;

describe("idle load", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    await db.execute(TRUNC);
    await db.delete(schema.riskCorridors); await db.delete(schema.landmarks); await db.delete(schema.advisories);
  });

  it("without Redis the watch flag never slows anything down", async () => {
    const saved = process.env.REDIS_URL; delete process.env.REDIS_URL;
    try { touchWatch(); expect(await isWatched()).toBe(true); } finally { if (saved !== undefined) process.env.REDIS_URL = saved; }
  });

  it("the simulation's own trips do not count as real work, but a real trip, incident or queued text does", async () => {
    expect(await hasRealWork()).toBe(false);
    await switchSimulation(true);
    expect(await hasRealWork()).toBe(false);
    const [t] = await db.insert(schema.tenants).values({ name: "Ojota Express", slug: "real-ojota", type: "company" }).returning();
    expect(await hasRealWork()).toBe(false);
    await db.insert(schema.outbox).values({ channel: "sms", toEnc: "x", body: "x", purpose: "test" });
    expect(await hasRealWork()).toBe(true);
    await db.execute(rawSql`delete from outbox`);
    expect(await hasRealWork()).toBe(false);
    expect(t.id).toBeTruthy();
  }, 60000);

  it("route geometry is cached and returned by id", async () => {
    await switchSimulation(true);
    const ids = (await db.select({ id: schema.routes.id }).from(schema.routes).limit(5)).map((r) => r.id);
    const a = await routePaths(ids);
    expect(a.size).toBe(ids.length);
    for (const id of ids) expect(a.get(id)!.length).toBeGreaterThan(1);
    await db.execute(rawSql`update routes set path = '[[0,0],[1,1]]'::jsonb where id = ${ids[0]}::uuid`);
    const b = await routePaths(ids);
    expect(b.get(ids[0])!.length).toBe(a.get(ids[0])!.length); // still the cached copy inside its 5 minute window
  }, 60000);

  it("advancing the simulation moves every trip on the road in one pass and writes history at most every 30 s", async () => {
    await switchSimulation(true);
    const ids = await demoTenantIds();
    const before = await db.select({ id: schema.trips.id, lat: schema.trips.lastLat, at: schema.trips.lastFixAt }).from(schema.trips).where(inArray(schema.trips.tenantId, ids));
    const t0 = new Date(Date.now() + 5 * 60_000);
    const moved = await advanceDemo(t0);
    expect(moved).toBeGreaterThan(20);
    const after = await db.select({ id: schema.trips.id, lat: schema.trips.lastLat, at: schema.trips.lastFixAt, status: schema.trips.status }).from(schema.trips).where(inArray(schema.trips.tenantId, ids));
    const stamped = after.filter((r) => r.at && r.at.getTime() === t0.getTime());
    expect(stamped.length).toBeGreaterThanOrEqual(moved);
    expect(after.length).toBeGreaterThanOrEqual(before.length);
    const [{ n: n0 }] = await db.execute<{ n: number }>(rawSql`select count(*)::int as n from positions where at = ${t0.toISOString()}::timestamptz`);
    expect(n0).toBeGreaterThan(0);
    // 10 s later: trips move again, but no new history rows (30 s throttle).
    const t1 = new Date(t0.getTime() + 10_000);
    await advanceDemo(t1);
    const [{ n: n1 }] = await db.execute<{ n: number }>(rawSql`select count(*)::int as n from positions where at = ${t1.toISOString()}::timestamptz`);
    expect(n1).toBe(0);
    const t2 = new Date(t0.getTime() + 35_000);
    await advanceDemo(t2);
    const [{ n: n2 }] = await db.execute<{ n: number }>(rawSql`select count(*)::int as n from positions where at = ${t2.toISOString()}::timestamptz`);
    expect(n2).toBeGreaterThan(0);
  }, 120000);

  it("the overdue rule still fires for a late trip and ignores an on-time one", async () => {
    const [ten] = await db.insert(schema.tenants).values({ name: "Late Lines", slug: "late-lines", type: "company" }).returning();
    const [veh1] = await db.insert(schema.vehicles).values({ tenantId: ten.id, plate: "LTE-001-AA", kind: "bus", model: "Hiace", seats: 14 }).returning();
    const [veh2] = await db.insert(schema.vehicles).values({ tenantId: ten.id, plate: "LTE-002-AA", kind: "bus", model: "Hiace", seats: 14 }).returning();
    const [route] = await db.insert(schema.routes).values({ tenantId: ten.id, name: "A – B", origin: "A", destination: "B", path: [[7, 9], [7.1, 9.1]], bufferM: 1000, expectedMinutes: 60, source: "manual" }).returning();
    const now = new Date();
    const mk = (vehicleId: string, code: string, minsAgo: number) => db.insert(schema.trips).values({ tenantId: ten.id, vehicleId, routeId: route.id, code, status: "departed", scheduledAt: new Date(now.getTime() - minsAgo * 60_000), departedAt: new Date(now.getTime() - minsAgo * 60_000), lastLat: 9, lastLon: 7, lastFixAt: now }).returning();
    const [late] = await mk(veh1.id, "SC-LATE1", 120); // 120 min of an expected 60 (limit 150% = 90 min)
    const [ok] = await mk(veh2.id, "SC-ONTM1", 30);
    expect(await runOverdue(now)).toBe(1);
    const inc = await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, late.id));
    expect(inc.length).toBe(1);
    expect((await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, ok.id))).length).toBe(0);
  }, 60000);

  it("the timer rules still read a route only when a detour needs checking", async () => {
    const [ten] = await db.insert(schema.tenants).values({ name: "Rules Lines", slug: "rules-lines", type: "company" }).returning();
    const [veh] = await db.insert(schema.vehicles).values({ tenantId: ten.id, plate: "RUL-001-AA", kind: "bus", model: "Hiace", seats: 14 }).returning();
    const [route] = await db.insert(schema.routes).values({ tenantId: ten.id, name: "A – B", origin: "A", destination: "B", path: [[7, 9], [7.1, 9.1]], bufferM: 1000, expectedMinutes: 60, source: "manual" }).returning();
    const now = new Date();
    await db.insert(schema.trips).values({ tenantId: ten.id, vehicleId: veh.id, routeId: route.id, code: "SC-RULE1", status: "departed", scheduledAt: now, departedAt: now, lastLat: 9.05, lastLon: 7.05, lastFixAt: now, offRouteM: 5 });
    await expect(runRuleTick(now)).resolves.toBe(0);
  }, 60000);
});
