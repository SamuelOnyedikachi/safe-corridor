/** Get a ride: fares, verification, deep links, VAPID signing (pure) and the request → cascade → accept → trip flow (DB). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { fareKobo, verification, OFFER_MS } from "@/lib/rides";
import { deepLinks, naira } from "@/lib/rides.labels";
import { vapidJwt } from "@/lib/webpush";

describe("rides (pure)", () => {
  it("prices base + per km, rounded to ₦50, with a minimum", () => {
    expect(fareKobo(10_000, { baseKobo: 50_000, perKmKobo: 15_000, minKobo: 70_000 })).toBe(200_000);
    expect(fareKobo(500, { baseKobo: 50_000, perKmKobo: 15_000, minKobo: 70_000 })).toBe(70_000);
    expect(naira(200_000)).toBe("₦2,000");
  });
  it("only verified drivers take rides", () => {
    expect(verification({ ninVerified: false, licenseNo: null, licenseExpires: null }).verified).toBe(false);
    expect(verification({ ninVerified: false, licenseNo: "X", licenseExpires: "2020-01-01" }, "2026-12-07").verified).toBe(false);
    expect(verification({ ninVerified: true, licenseNo: "X", licenseExpires: "2030-01-01" }, "2026-12-07").label).toBe("NIN + licence");
  });
  it("prefills other apps", () => {
    const l = deepLinks([3.35, 6.6], [3.38, 6.5], "Yaba");
    expect(l.map((x) => x.name)).toEqual(["Bolt", "Uber", "inDrive"]);
    expect(l[1].url).toContain("dropoff[latitude]=6.500000");
  });
  it("signs a VAPID JWT with ES256", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwt = vapidJwt("https://fcm.googleapis.com", privateKey);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(p, "base64url").toString()).aud).toBe("https://fcm.googleapis.com");
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });
});

describe("DB: request, 30 s cascade, accept, tracked trip", () => {
  let rider = "", d1 = "", d2 = "", d3 = "", tenantId = "";
  const vw = (id: string, name: string, driver = false): Viewer => ({ user: { id, displayName: name }, isSuperAdmin: false, memberships: driver ? [{ role: "driver", tenantId, tenantName: "Cabs", tenantType: "company" }] : [] } as unknown as Viewer);
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`);
    const [op] = await db.insert(schema.tenants).values({ name: "Cabs", slug: "rides-cabs", type: "company" }).returning();
    tenantId = op.id;
    const mk = async (u: string, n: string) => (await db.insert(schema.users).values({ username: u, displayName: n, passwordHash: "x" }).returning())[0].id;
    rider = await mk("rd-rider", "Ada Obi"); d1 = await mk("rd-d1", "Tunde Near"); d2 = await mk("rd-d2", "Kemi Next"); d3 = await mk("rd-d3", "Unverified Far");
    let i = 0;
    for (const [d, ok, at] of [[d1, true, [3.351, 6.601]], [d2, true, [3.36, 6.61]], [d3, false, [3.352, 6.6]]] as [string, boolean, [number, number]][]) {
      await db.insert(schema.memberships).values({ userId: d, tenantId, role: "driver" });
      await db.insert(schema.drivers).values({ userId: d, tenantId, licenseNo: ok ? "L1" : null, licenseExpires: "2035-01-01" });
      const [veh] = await db.insert(schema.vehicles).values({ tenantId, plate: `CAB-${++i}`, seats: 4, kind: "car" }).returning();
      await db.insert(schema.rideDrivers).values({ userId: d, tenantId, vehicleId: veh.id, available: true, lastLat: at[1], lastLon: at[0], lastAt: new Date() });
    }
    await db.insert(schema.rideFares).values({ tenantId, baseKobo: 40_000, perKmKobo: 10_000, minKobo: 50_000 });
  });
  afterAll(async () => { await sql.end(); });

  it("cascades to the next nearest after 30 s and becomes a tracked cab trip", async () => {
    const R = await import("@/lib/rides");
    const list = await R.nearbyDrivers([3.35, 6.6], [3.38, 6.5]);
    expect(list.map((d) => d.first)).toEqual(["Tunde", "Kemi"]);
    const made = await R.requestRide(rider, { pickup: [3.35, 6.6], pickupLabel: "Ikeja", drop: [3.38, 6.5], dropLabel: "Yaba", payment: "cash" });
    const id = (made as { id: string }).id;
    expect((await R.currentOffer(d1))?.pickup).toBe("Ikeja");
    expect(await R.currentOffer(d2)).toBeNull();
    await R.advance(id, null, Date.now() + OFFER_MS + 1000);
    const [row] = await db.select().from(schema.rideRequests).where(eq(schema.rideRequests.id, id));
    expect(row.offerDriverUserId).toBe(d2);
    expect(row.tried).toEqual([d1]);
    expect((await R.acceptRide(vw(d1, "Tunde Near", true), id)).error).toBeTruthy();
    const ok = await R.acceptRide(vw(d2, "Kemi Next", true), id);
    expect("tripId" in ok).toBe(true);
    const [trip] = await db.select().from(schema.trips).where(eq(schema.trips.id, (ok as { tripId: string }).tripId));
    expect(trip).toMatchObject({ kind: "cab", status: "boarding", driverUserId: d2 });
    const view = await R.riderView(rider, id);
    expect(view?.driver?.first).toBe("Kemi");
    expect(view?.status).toBe("accepted");
    // Busy drivers drop out of the list.
    expect((await R.nearbyDrivers([3.35, 6.6], null)).map((d) => d.first)).toEqual(["Tunde"]);
    await R.driverStep(d2, id, "arrived");
    await R.driverStep(d2, id, "in_progress");
    expect((await db.select().from(schema.trips).where(eq(schema.trips.id, trip.id)))[0].status).toBe("departed");
    await R.confirmArrival(rider, id, 5);
    expect((await db.select().from(schema.trips).where(eq(schema.trips.id, trip.id)))[0].status).toBe("arrived");
    expect((await R.rideDriverState(d2))?.ratingCount).toBe(1);
  });

  it("expires when nobody is left to ask", async () => {
    const R = await import("@/lib/rides");
    await db.update(schema.rideDrivers).set({ available: false });
    const made = await R.requestRide(rider, { pickup: [3.35, 6.6], pickupLabel: "Ikeja", drop: [3.38, 6.5], dropLabel: "Yaba", payment: "transfer" });
    const v = await R.riderView(rider, (made as { id: string }).id);
    expect(v?.status).toBe("expired");
  });
});
