/** Everyday movement against the database: consent record, background ride memory, unconfirmed match, left-item relay, retention. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { invalidateSettings } from "@/lib/settings";

const LAT = 6.55, MPD = 111_320 * Math.cos((LAT * Math.PI) / 180);
const vw = (id: string, extra: Partial<Viewer> = {}): Viewer => ({ user: { id, phone: "+2348031234567" }, isSuperAdmin: false, memberships: [], ...extra } as unknown as Viewer);

describe("DB: everyday rides and left items", () => {
  let rider = "", driver = "", stranger = "", opAdmin = "", tenantId = "", vehicleId = "", tripId = "";
  const start = Date.now() - 50 * 60_000;
  // 4 min at 36 km/h, a 3 min stop, 6 min at 30 km/h, then 10 min still: one ride with one stop.
  const legs: [number, number][] = [[240, 36], [180, 0], [360, 30], [600, 0]];
  const pts: { t: number; lon: number; lat: number }[] = [];
  { let t = start, x = 3.36 * MPD; for (const [s, k] of legs) for (let i = 0; i < s; i += 10) { x += (k / 3.6) * 10; t += 10_000; pts.push({ t, lon: x / MPD, lat: LAT }); } }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`);
    invalidateSettings();
    const [op] = await db.insert(schema.tenants).values({ name: "Mv Lines", slug: "mv-lines", type: "company" }).returning();
    tenantId = op.id;
    const mk = async (username: string, displayName: string, phone?: string) => (await db.insert(schema.users).values({ username, displayName, passwordHash: "x", phone }).returning())[0].id;
    rider = await mk("mv-rider", "Ada Obi"); driver = await mk("mv-driver", "Tunde Bello", "+2348031234567"); stranger = await mk("mv-other", "Other Person"); opAdmin = await mk("mv-op", "Op Admin");
    await db.insert(schema.memberships).values([{ userId: driver, tenantId, role: "driver" }, { userId: opAdmin, tenantId, role: "owner_admin" }]);
    const [veh] = await db.insert(schema.vehicles).values({ tenantId, plate: "LAG-123XY", seats: 14, model: "Hiace", color: "Yellow" }).returning();
    vehicleId = veh.id;
    const [route] = await db.insert(schema.routes).values({ tenantId, name: "Mv", origin: "Ikeja", destination: "Yaba", path: [[3.36, LAT], [3.45, LAT]], expectedMinutes: 40 }).returning();
    const [trip] = await db.insert(schema.trips).values({ tenantId, routeId: route.id, vehicleId, driverUserId: driver, code: "SC-MV001", scheduledAt: new Date(start - 60_000), departedAt: new Date(start), status: "departed" }).returning();
    tripId = trip.id;
    await db.insert(schema.positions).values(pts.map((p) => ({ vehicleId, tripId, at: new Date(p.t + 2_000), lat: p.lat + 0.00008, lon: p.lon, speedKph: null, heading: null, source: "phone" })));
  });
  afterAll(async () => { await sql.end(); });

  it("stores nothing without consent, and records consent changes", async () => {
    const { ingestPoints, setConsent, getConsent } = await import("@/lib/movement/server");
    expect((await ingestPoints(rider, [{ at: Date.now(), lat: LAT, lon: 3.36 }], "web")).accepted).toBe(0);
    await setConsent(rider, { location: true, motion: false }, "203.0.113.9");
    expect((await getConsent(rider)).location).toBe(true);
    const ev = await db.select().from(schema.consentEvents).where(eq(schema.consentEvents.userId, rider));
    expect(ev.map((e) => `${e.signal}:${e.granted}`)).toEqual(["location:true"]);
    expect(ev[0].ipHash).not.toContain("203.0.113.9");
  });

  it("remembers the ride and suggests the driver's vehicle, unconfirmed", async () => {
    const { ingestPoints, listRides } = await import("@/lib/movement/server");
    const r = await ingestPoints(rider, pts.map((p) => ({ at: p.t, lat: p.lat, lon: p.lon, acc: 12 })), "web");
    expect(r.accepted).toBe(pts.length);
    const rides = await listRides(rider);
    expect(rides).toHaveLength(1);
    expect(rides[0].stops).toBe(1);
    expect(rides[0].mode).toBe("passenger");
    expect(rides[0].match).toMatchObject({ status: "unconfirmed", driverFirst: "Tunde", plate: "LAG-123XY", operator: "Mv Lines" });
    expect(rides[0].canReport).toBe(true);
    // Re-running detection updates the same ride instead of adding another.
    await ingestPoints(rider, [{ at: Date.now(), lat: LAT, lon: pts[pts.length - 1].lon }], "web");
    expect(await listRides(rider)).toHaveLength(1);
  });

  it("relays a left-item request without revealing numbers", async () => {
    const { listRides } = await import("@/lib/movement/server");
    const L = await import("@/lib/lostItems");
    const [ride] = await listRides(rider);
    const made = await L.createLostReport(rider, ride.id, { item: "Black backpack", details: "Back row" }, null);
    expect("id" in made).toBe(true);
    const id = (made as { id: string }).id;
    expect(await L.lostThread(vw(stranger), id)).toBeNull();
    const asDriver = await L.lostThread(vw(driver), id);
    expect(asDriver?.role).toBe("driver");
    expect(asDriver?.reporterFirst).toBe("Ada");
    await L.postLostMessage(vw(rider), id, "Call me on 0803 123 4567 please");
    await L.shareDriverPhone(vw(driver), id);
    const asRider = await L.lostThread(vw(rider), id);
    expect(asRider?.messages.find((m) => m.body.includes("Call me"))?.body).not.toContain("123 4567");
    expect(asRider?.messages.find((m) => m.kind === "phone")?.body).toBe("+2348031234567");
    const op = vw(opAdmin, { memberships: [{ role: "owner_admin", tenantId, tenantName: "Mv Lines", tenantType: "company" }] as Viewer["memberships"] });
    const asOp = await L.lostThread(op, id);
    expect(asOp?.role).toBe("operator");
    expect(asOp?.messages.find((m) => m.kind === "phone")?.body).not.toContain("234");
    expect((await L.lostForOperator(op)).map((r) => r.id)).toEqual([id]);
    expect((await L.lostForDriver(driver)).map((r) => r.id)).toEqual([id]);
    // One request per ride; misuse closes it.
    expect(await L.createLostReport(rider, ride.id, { item: "Again" }, null)).toEqual({ id });
    await L.reportLostAbuse(vw(driver), id, "Spam");
    expect((await L.postLostMessage(vw(rider), id, "hello")).error).toBeTruthy();
  });

  it("lets the rider confirm or correct, and deletes on request and after retention", async () => {
    const { decideMatch, listRides, deleteMyMovement } = await import("@/lib/movement/server");
    const { runRetention } = await import("@/lib/retention");
    const [ride] = await listRides(rider);
    await decideMatch(rider, ride.id, true);
    expect((await listRides(rider))[0].match?.status).toBe("confirmed");
    await db.update(schema.movementPoints).set({ at: new Date(Date.now() - 40 * 86_400_000) }).where(eq(schema.movementPoints.userId, rider));
    const r = await runRetention();
    expect(r.movementPoints).toBeGreaterThan(0);
    await deleteMyMovement(rider, null);
    expect(await listRides(rider)).toHaveLength(0);
  });
});
