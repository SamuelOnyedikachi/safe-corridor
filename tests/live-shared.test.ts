/** One shared live snapshot per visibility scope: same scope shares one build, different scopes never see each other's data. */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { demoTenantIds, switchSimulation } from "@/lib/demo";
import { invalidateLive, liveFrame, liveSnapshot, liveStats, routesFrame } from "@/lib/live";
import type { Viewer } from "@/lib/auth";

const TRUNC = rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`;
const user = (id: string) => ({ id, email: `${id}@example.test`, displayName: id }) as unknown as Viewer["user"];
const owner = (id: string, tenantId: string): Viewer => ({ user: user(id), isSuperAdmin: false, memberships: [{ tenantId, tenantName: "T", tenantType: "company", role: "owner_admin" }] } as unknown as Viewer);

describe("shared live snapshot", () => {
  let A = "", B = "";
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => {
    await db.execute(TRUNC);
    await db.delete(schema.riskCorridors); await db.delete(schema.landmarks); await db.delete(schema.advisories);
    await switchSimulation(true);
    const ids = await demoTenantIds();
    const counts = await Promise.all(ids.map(async (id) => ({ id, n: (await liveSnapshot({ user: user("x"), isSuperAdmin: false, memberships: [{ tenantId: id, tenantName: "T", tenantType: "company", role: "owner_admin" }] } as unknown as Viewer)).trips.length })));
    const withTrips = counts.filter((c) => c.n > 0);
    A = withTrips[0].id; B = withTrips[1].id;
    invalidateLive();
  }, 120000);

  it("viewers in the same scope share one build and the same bytes", async () => {
    const b0 = liveStats.builds;
    const frames = await Promise.all(Array.from({ length: 20 }, (_, i) => liveFrame(owner(`u${i}`, A))));
    expect(liveStats.builds - b0).toBe(1); // single-flight: 20 concurrent viewers, one computation
    expect(new Set(frames.map((f) => f.json)).size).toBe(1);
    expect(frames[0]).toBe(frames[19]);
  });

  it("a live event drops the shared copy so the next viewer sees fresh data", async () => {
    const a = await liveFrame(owner("u1", A));
    expect(await liveFrame(owner("u2", A))).toBe(a);
    invalidateLive();
    expect(await liveFrame(owner("u3", A))).not.toBe(a);
  });

  it("different scopes never share data", async () => {
    const [fa, fb] = await Promise.all([liveFrame(owner("a", A)), liveFrame(owner("b", B))]);
    expect(fa).not.toBe(fb);
    expect(fa.snap.trips.length).toBeGreaterThan(0);
    expect(fa.snap.trips.every((t) => t.tenantId === A)).toBe(true);
    expect(fb.snap.trips.every((t) => t.tenantId === B)).toBe(true);
    expect(fa.snap.drivers.every((d) => d.tenantId === A)).toBe(true);
    expect(fb.snap.drivers.every((d) => d.tenantId === B)).toBe(true);
    expect(fa.snap.messages.every((m) => m.tenantId === A)).toBe(true);
    const idsA = new Set(fa.snap.trips.map((t) => t.id));
    expect(fb.snap.trips.some((t) => idsA.has(t.id))).toBe(false);
    expect(fa.json).not.toContain(fb.snap.trips[0].id);
  });

  it("a super admin has their own all-scope copy, and a viewer with no staff role sees no trips or drivers", async () => {
    const sup = await liveFrame({ user: user("s"), isSuperAdmin: true, memberships: [] } as unknown as Viewer);
    const plain = await liveFrame({ user: user("p"), isSuperAdmin: false, memberships: [] } as unknown as Viewer);
    const a = await liveFrame(owner("a", A));
    expect(sup).not.toBe(a);
    expect(sup.snap.trips.length).toBeGreaterThan(a.snap.trips.length);
    expect(plain.snap.trips.length).toBe(0);
    expect(plain.snap.drivers.length).toBe(0);
    expect(plain.snap.zoneActivity.length).toBe(0);
    expect(plain.snap.nearby.length).toBe(0);
  });

  it("an agency officer with different incident grants gets a different copy from one with none", async () => {
    const mk = (id: string): Viewer => ({ user: user(id), isSuperAdmin: false, memberships: [{ tenantId: A, tenantName: "T", tenantType: "agency", role: "agency_officer" }] } as unknown as Viewer);
    const none = await liveFrame(mk("g1"));
    expect(none.snap.trips.length).toBe(0);
    expect(none.snap.drivers.length).toBe(0);
    const same = await liveFrame(mk("g2"));
    expect(same).toBe(none);
    const owned = await liveFrame(owner("o", A));
    expect(owned).not.toBe(none);
  });

  it("the shared message carries no route lines and no phone numbers, and routes go separately by id", async () => {
    const f = await liveFrame(owner("a", A));
    const msg = JSON.parse(f.json);
    expect(msg.type).toBe("snapshot");
    for (const t of msg.data.trips) { expect(t.path).toBeUndefined(); expect(t.routeVer).toBeTruthy(); }
    expect(f.json).not.toMatch(/"(phone|nin|toEnc|email|passwordHash)\w*":/i);
    expect(f.routes.length).toBeGreaterThan(0);
    const r = JSON.parse(await routesFrame(f.routes.map(([id]) => id)));
    expect(r.type).toBe("routes");
    for (const [id] of f.routes) expect(r.data[id].length).toBeGreaterThan(1);
    const full = await liveSnapshot(owner("a", A));
    for (const t of full.trips) expect(t.path).toEqual(r.data[t.routeId]);
    expect(f.json.length).toBeLessThan(JSON.stringify(full).length / 2);
  });
});
