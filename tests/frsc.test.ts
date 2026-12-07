/** FRSC critical corridors, the standing manifest feed (FRSC vs super admin), corridor alarm routing and trip joins. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { FRSC_CORRIDORS, corridorAt, routeCorridor } from "@/lib/frsc/corridors";
import { canViewManifest } from "@/lib/permissions";
import { coMovement } from "@/lib/tripJoins";
import { pointAlong } from "@/lib/geo";

describe("FRSC corridors (pure)", () => {
  it("has the 11 corridors snapped to roads", () => {
    expect(FRSC_CORRIDORS).toHaveLength(11);
    expect(FRSC_CORRIDORS[5].name).toBe("Abuja – Kaduna – Kano");
    for (const c of FRSC_CORRIDORS) { expect(c.path.length).toBeGreaterThan(20); expect(c.lengthKm).toBeGreaterThan(50); }
  });
  it("finds the corridor for a point and a route", () => {
    const c6 = FRSC_CORRIDORS[5];
    expect(corridorAt(pointAlong(c6.path, 0.5))?.key).toBe("frsc-06");
    expect(corridorAt([3.35, 6.6])?.key ?? null).not.toBe("frsc-06");
    expect(corridorAt([13.15, 11.85])).toBeNull(); // Maiduguri: not on a corridor
    expect(routeCorridor(c6.path.slice(10, 80))?.key).toBe("frsc-06");
  });
  it("FRSC sees every public and private manifest without an incident, but not convoys; super admin sees all", () => {
    const frsc = { isSuperAdmin: false, user: { id: "u" }, memberships: [{ role: "agency_officer", tenantId: "f" }] } as unknown as Viewer;
    const sup = { isSuperAdmin: true, user: { id: "s" }, memberships: [] } as unknown as Viewer;
    const trip = { tenantId: "op" };
    expect(canViewManifest(frsc, trip, { activeIncident: false, agencyGranted: false, isFrsc: true, departed: false })).toBe(true);
    expect(canViewManifest(frsc, trip, { activeIncident: true, agencyGranted: false, isFrsc: true, govConvoy: true })).toBe(false);
    expect(canViewManifest(sup, trip, { activeIncident: false, agencyGranted: false, govConvoy: true })).toBe(true);
    expect(canViewManifest(frsc, trip, { activeIncident: false, agencyGranted: false, isFrsc: false })).toBe(false);
  });
  it("measures co-movement and splits", () => {
    const veh = Array.from({ length: 40 }, (_, i) => ({ at: i * 30_000, lat: 9 + i * 0.002, lon: 7.4 }));
    const onBus = veh.map((v) => ({ ...v, lon: v.lon + 0.0003 }));
    expect(coMovement(onBus, veh).metres).toBeGreaterThan(8000);
    const off = veh.map((v, i) => ({ ...v, lat: i < 10 ? v.lat : 9 + 10 * 0.002 }));
    expect(coMovement(off, veh).split).toBe(true);
  });
});

describe("DB: feed, corridor alarms, joins", () => {
  const ids: Record<string, string> = {};
  const viewer = (id: string, sup: boolean, memberships: object[] = []) => ({ user: { id, displayName: "x" }, isSuperAdmin: sup, memberships } as unknown as Viewer);
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings, private_travellers restart identity cascade`);
    const t = async (slug: string, type: "company" | "agency" | "fleet", extra: object = {}) => (await db.insert(schema.tenants).values({ name: slug, slug, type, ...extra }).returning())[0].id;
    ids.op = await t("fr-op", "company"); ids.gov = await t("fr-gov", "fleet", { groupKind: "government" }); ids.frsc = await t("fr-frsc", "agency", { agencyKind: "frsc" });
    const u = async (n: string, phone?: string) => (await db.insert(schema.users).values({ username: n, displayName: n, passwordHash: "x", phone: phone ?? null }).returning())[0].id;
    ids.officer = await u("fr-officer"); ids.rider = await u("fr-rider", "2348030009777");
    await db.insert(schema.memberships).values({ userId: ids.officer, tenantId: ids.frsc, role: "agency_officer" });
    const c6 = FRSC_CORRIDORS[5];
    for (const [k, ten] of [["pub", ids.op], ["gov", ids.gov]] as const) {
      const [r] = await db.insert(schema.routes).values({ tenantId: ten, name: k, origin: "Abuja", destination: "Kano", path: c6.path, bufferM: 2000, expectedMinutes: 300 }).returning();
      const [v] = await db.insert(schema.vehicles).values({ tenantId: ten, plate: `FR-${k}`, seats: 14 }).returning();
      const mid = pointAlong(c6.path, 0.3);
      const [tr] = await db.insert(schema.trips).values({ tenantId: ten, routeId: r.id, vehicleId: v.id, code: `SC-FR${k}`, status: "departed", scheduledAt: new Date(Date.now() - 3_600_000), departedAt: new Date(Date.now() - 3_600_000), lastLat: mid[1], lastLon: mid[0], lastFixAt: new Date() }).returning();
      ids[`trip_${k}`] = tr.id; ids[`veh_${k}`] = v.id;
    }
    if (ids.gov) {
      const { encrypt, hmac } = await import("@/lib/crypto");
      await db.insert(schema.passengers).values({ tripId: ids.trip_pub, seatNo: 1, nameEnc: encrypt("Ada Obi"), phoneEnc: encrypt("2348030009777"), phoneHash: hmac("2348030009777", "phone"), nokNameEnc: encrypt("Obi Obi"), nokPhoneEnc: encrypt("2348030009778") });
    }
  });
  afterAll(async () => { await sql.end(); });

  it("FRSC feed excludes government trips; super admin sees them", async () => {
    const { manifestFeed } = await import("@/lib/manifestAccess");
    const f = await manifestFeed(viewer(ids.officer, false, [{ role: "agency_officer", tenantId: ids.frsc }]));
    expect(f?.who).toBe("frsc");
    expect(f!.rows.map((r) => r.code)).toEqual(["SC-FRpub"]);
    expect(f!.rows[0].frsc).toBe("FRSC 6");
    const s = await manifestFeed(viewer("00000000-0000-0000-0000-000000000000", true));
    expect(s!.rows.map((r) => r.code).sort()).toEqual(["SC-FRgov", "SC-FRpub"]);
    expect(await manifestFeed(viewer(ids.rider, false))).toBeNull();
  });

  it("routes a corridor alarm to FRSC straight away", async () => {
    const { autoFeedAgencies } = await import("@/lib/agency");
    const mid = pointAlong(FRSC_CORRIDORS[5].path, 0.3);
    const [inc] = await db.insert(schema.incidents).values({ tenantId: ids.op, tripId: ids.trip_pub, vehicleId: ids.veh_pub, trigger: "passenger_panic", severity: "low", lat: mid[1], lon: mid[0], ackDeadline: new Date(Date.now() + 60_000) } as never).returning();
    await autoFeedAgencies(inc.id);
    const grants = await db.select().from(schema.agencyGrants).where(eq(schema.agencyGrants.incidentId, inc.id));
    expect(grants.map((g) => g.agencyTenantId)).toContain(ids.frsc);
    expect((await db.select().from(schema.incidents).where(eq(schema.incidents.id, inc.id)))[0].frscCorridor).toBe("frsc-06");
  });

  it("offers the trip, refuses a far tap, and keeps a near tap pending", async () => {
    const { notifyManifestJoins, myJoinOffers, requestJoin } = await import("@/lib/tripJoins");
    expect(await notifyManifestJoins(ids.trip_pub)).toBe(1);
    const offers = await myJoinOffers(ids.rider);
    expect(offers.map((o) => o.code)).toEqual(["SC-FRpub"]);
    expect(offers[0].join?.status).toBe("offered");
    expect(await requestJoin(ids.rider, ids.trip_pub, { lat: 6.5, lon: 3.4 })).toEqual({ error: "Join when you're at the bus." });
    const mid = pointAlong(FRSC_CORRIDORS[5].path, 0.3);
    const r = await requestJoin(ids.rider, ids.trip_pub, { lat: mid[1] + 0.0003, lon: mid[0] });
    expect("status" in r && r.status).toBe("pending");
    const { onBoardPhones } = await import("@/lib/tripJoins");
    expect((await onBoardPhones([ids.trip_pub])).get(ids.trip_pub) ?? 0).toBe(0); // pending never counts
  });
});
