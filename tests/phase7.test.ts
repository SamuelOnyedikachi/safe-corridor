/** Phase 7: private trips, real OSM landmarks (incl. health and government), senatorial districts, ambulance onboarding and dispatch. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { cleanName, levelOf, phonesIn, looksDuplicate, acceptAiName, ruleSuggestion } from "@/lib/facilities";
import { LANDMARK_KINDS, LANDMARK_ICON, HELP_KINDS, REVIEW_FIRST_KINDS } from "@/lib/landmarkKinds";
import { kindFrom } from "@/lib/landmarks";
import { searchAreas, listAreas, getArea, areaAt } from "@/lib/areas";
import { polygonAreaM2 } from "@/lib/geo";
import { isStaff, homeFor } from "@/lib/permissions";
import { invalidateSettings } from "@/lib/settings";
import { hmac } from "@/lib/crypto";

const viewer = (over: Partial<Viewer>): Viewer => ({ user: { id: "u" }, isSuperAdmin: false, memberships: [], ...over } as unknown as Viewer);
const m = (role: string, tenantId = "T1") => ({ role, tenantId, tenantName: "x", tenantType: "company" }) as Viewer["memberships"][number];

describe("landmark kinds and facility clean-up (pure)", () => {
  it("has every requested kind with a uniform icon", () => {
    for (const k of ["police", "fuel", "transport", "hospital", "health", "pharmacy", "school", "church", "mosque", "government"]) {
      expect(Object.keys(LANDMARK_KINDS)).toContain(k);
      expect(LANDMARK_ICON[k as keyof typeof LANDMARK_ICON].color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(HELP_KINDS).toContain("health"); expect(REVIEW_FIRST_KINDS).toEqual(expect.arrayContaining(["hospital", "health"]));
  });
  it("maps OSM tags to kinds, including government offices and townhalls", () => {
    expect(kindFrom("townhall")).toBe("government"); expect(kindFrom("government")).toBe("government");
    expect(kindFrom("clinic")).toBe("health"); expect(kindFrom("hospital")).toBe("hospital"); expect(kindFrom("pharmacy")).toBe("pharmacy");
    expect(kindFrom("bus_station")).toBe("transport"); expect(kindFrom("place_of_worship christian")).toBe("church");
  });
  it("cleans names and guesses levels from the source only", () => {
    expect(cleanName("GENERAL HOSPITAL LOKOJA, Nigeria")).toBe("General Hospital Lokoja");
    expect(levelOf("hospital", "Federal Medical Centre Lokoja", {})).toBe("fmc");
    expect(levelOf("health", "Primary Health Centre Koton Karfe", {})).toBe("phc");
    expect(phonesIn({ phone: "+234 803 000 0000; 0803 111 2222" }).length).toBe(2);
    expect(phonesIn({})).toEqual([]);
  });
  it("never accepts AI names with words not in the source", () => {
    expect(acceptAiName("GEN. HOSP. OKENE", "Gen. Hosp. Okene")).toBe(true);
    expect(acceptAiName("Clinic", "St Mary Specialist Clinic")).toBe(false);
    const s = ruleSuggestion({ i: 0, kind: "hospital", name: "general hospital okene", tags: {}, at: [6.23, 7.55] });
    expect(s.name).toBe("General Hospital Okene");
  });
  it("flags near-identical facilities as duplicates", () => {
    const a = { kind: "hospital", name: "General Hospital Okene", at: [6.23, 7.55] as [number, number] };
    expect(looksDuplicate(a, { ...a, name: "Okene General Hospital", at: [6.2305, 7.5502] })).toBe(true);
    expect(looksDuplicate(a, { ...a, name: "Okene General Hospital", at: [6.3, 7.55] })).toBe(false);
  });
});

describe("committed OSM snapshot", () => {
  const snap = JSON.parse(fs.readFileSync("data/landmarks/osm-corridors.json", "utf8"));
  it("is real OSM data along the corridors with unique ids and Nigerian coordinates", () => {
    expect(snap.source).toMatch(/OpenStreetMap/);
    expect(snap.rows.length).toBeGreaterThan(1000);
    const ids = new Set(snap.rows.map((r: { osm: string }) => r.osm));
    expect(ids.size).toBe(snap.rows.length);
    for (const r of snap.rows) {
      expect(r.osm).toMatch(/^(node|way|relation)\/\d+$/);
      expect(r.lat).toBeGreaterThan(4); expect(r.lat).toBeLessThan(14); expect(r.lon).toBeGreaterThan(2.6); expect(r.lon).toBeLessThan(14.7);
    }
    for (const k of ["police", "fuel", "transport", "hospital", "health", "school", "church", "mosque", "government"]) expect(snap.byKind[k]).toBeGreaterThan(0);
  });
});

describe("senatorial districts (measure-area tool)", () => {
  it("lists all 109 and finds Abia North by name", () => {
    expect(listAreas("senatorial").length).toBe(109);
    expect(listAreas("state").length).toBe(37);
    const hit = searchAreas("Abia North")[0];
    expect(hit.level).toBe("senatorial"); expect(hit.state).toMatch(/Abia/);
    expect(searchAreas("abia north senatorial district")[0].id).toBe(hit.id);
  });
  it("returns a polygon with a sensible area and resolves a point to its district", () => {
    const a = getArea(searchAreas("Kogi West")[0].id)!;
    expect(a.level).toBe("senatorial");
    const km2 = polygonAreaM2(a.ring) / 1e6;
    expect(km2).toBeGreaterThan(5_000); expect(km2).toBeLessThan(30_000);
    expect(areaAt([6.74, 7.8]).senatorial).toMatch(/Kogi/);
  });
});

describe("roles (pure)", () => {
  it("keeps ambulance crews out of staff pages", () => {
    expect(isStaff(viewer({ memberships: [m("ambulance")] }))).toBe(false);
    expect(isStaff(viewer({ memberships: [m("control_operator")] }))).toBe(true);
    expect(homeFor(viewer({ memberships: [m("ambulance")] }))).toBe("/app/ambulance");
  });

});

describe("DB: landmark import, private trip, ambulance flow", () => {
  const admin = viewer({ user: { id: "" } as Viewer["user"], isSuperAdmin: true });
  const phone = "2348030001234";
  const ph = hmac(phone, "phone");

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, landmarks, ambulance_providers, private_travellers, private_companions, audit_log, outbox, platform_settings restart identity cascade`);
    invalidateSettings();
    const [u] = await db.insert(schema.users).values({ username: "p7admin", displayName: "P7 Admin", passwordHash: "x" }).returning();
    (admin.user as { id: string }).id = u.id;
  });
  afterAll(async () => { await sql.end(); });

  it("imports the snapshot idempotently, health kinds pending, others approved but unverified", async () => {
    const { importSnapshot, readSnapshot } = await import("@/lib/landmarkImport");
    const rows = readSnapshot().rows.filter((r) => r.state === "Kogi").slice(0, 120);
    const dry = await importSnapshot({ rows, apply: false });
    expect(dry.dryRun).toBe(true);
    expect((await db.select().from(schema.landmarks)).length).toBe(0);
    const a = await importSnapshot({ rows, apply: true, removeFake: true });
    expect(a.inserted).toBe(rows.length);
    const b = await importSnapshot({ rows, apply: true });
    expect(b.inserted).toBe(0); expect(b.unchanged + b.updated).toBe(rows.length);
    const all = await db.select().from(schema.landmarks);
    expect(all.length).toBe(rows.length);
    for (const l of all) {
      expect(l.osmId).toBeTruthy(); expect(l.verified).toBe(false);
      if (["hospital", "health", "pharmacy"].includes(l.kind)) expect(l.reviewStatus).toBe("pending");
    }
  });

  it("only shows approved landmarks as nearest help", async () => {
    const { nearestLandmarks } = await import("@/lib/advisories");
    const pending = (await db.select().from(schema.landmarks).where(eq(schema.landmarks.reviewStatus, "pending")));
    const near = Object.values(await nearestLandmarks(pending.length ? [pending[0].lon, pending[0].lat] : [6.74, 7.8], { maxKm: 50 })).flat();
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((n) => n.reviewStatus === "approved" && !pending.some((p) => p.id === n.id))).toBe(true);
  });

  it("runs a private trip: profile, car, companions, start, fixes, share view, end", async () => {
    const P = await import("@/lib/privateTrips");
    expect("error" in await P.startPrivateTrip(phone, { vehicleId: "00000000-0000-0000-0000-000000000000", origin: {}, dest: {}, expectedArrival: new Date(), companionIds: [] })).toBe(true);
    expect("ok" in await P.saveProfile(phone, { name: "Test Traveller", nokName: "Test Kin", nokPhone: "08030001235", nokRelationship: "Sister" })).toBe(true);
    const car = await P.registerVehicle(ph, { plate: "tst 123 aa", make: "Toyota Corolla", colour: "Blue", seats: 5 });
    if (!("id" in car)) throw new Error(car.error);
    const c = await P.addCompanion(ph, { name: "Test Companion", ageBand: "adult" });
    if (!("id" in c)) throw new Error(c.error);
    const started = await P.startPrivateTrip(phone, { vehicleId: car.id, origin: { state: "Kogi", lga: "Lokoja" }, dest: { state: "FCT", lga: "Abuja Municipal" }, expectedArrival: new Date(Date.now() + 4 * 3_600_000), companionIds: [c.id] });
    if (!("tripId" in started)) throw new Error(started.error);
    const again = await P.startPrivateTrip(phone, { vehicleId: car.id, origin: { state: "Kogi", lga: "Lokoja" }, dest: { state: "FCT", lga: "Abuja Municipal" }, expectedArrival: new Date(Date.now() + 4 * 3_600_000), companionIds: [] });
    expect("error" in again).toBe(true);
    await P.recordPrivateFixes(ph, started.tripId, [{ lat: 7.9, lon: 6.75 }]);
    const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, started.tripId));
    expect(t.kind).toBe("private"); expect(t.lastLat).toBeCloseTo(7.9, 3);
    const share = await P.createShareLink(ph, started.tripId);
    if (!("token" in share)) throw new Error(share.error);
    const view = await P.shareView(share.token);
    expect(JSON.stringify(view)).not.toMatch(/Companion|TST-123|2348030001234/);
    expect(view).toBeTruthy();
    const other = await P.createShareLink(hmac("2348039999999", "phone"), started.tripId);
    expect("error" in other).toBe(true);
    const { invalidateFeed, mapFeed } = await import("@/lib/liveMap");
    invalidateFeed();
    const pub = (await mapFeed(null)).vehicles.filter((x) => x.private);
    expect(pub.length).toBe(1);
    expect(pub[0].plate).toBe("Private car"); expect(JSON.stringify(pub[0])).not.toMatch(/TST|Corolla|Test Traveller/);
    expect("ok" in await P.endPrivateTrip(ph, started.tripId)).toBe(true);
    expect(await P.activePrivateTrip(ph)).toBeFalsy();
  });

  it("onboards, verifies and dispatches an ambulance; crew sees no passenger names", async () => {
    const A = await import("@/lib/ambulance");
    const bad = await A.submitApplication({ orgName: "Test Ambulance", providerType: "private", contactName: "Test Contact", contactEmail: "amb@example.test", phones: ["123"], baseState: "Kogi" }, []);
    expect("error" in bad).toBe(true);
    const tooBig = await A.submitApplication({ orgName: "Test Ambulance", providerType: "private", contactName: "Test Contact", contactEmail: "amb@example.test", phones: ["08030001299"], baseState: "Kogi" }, [{ name: "x.exe", mime: "application/x-msdownload", bytes: Buffer.from("x") }]);
    expect("error" in tooBig).toBe(true);
    const ok = await A.submitApplication({ orgName: "Test Ambulance", providerType: "private", contactName: "Test Contact", contactEmail: "amb@example.test", phones: ["08030001299"], baseState: "Kogi", baseLga: "Lokoja", units: 2 }, [{ name: "licence.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.4 test") }]);
    if (!("id" in ok)) throw new Error(ok.error);
    expect("error" in await A.submitApplication({ orgName: "test ambulance", providerType: "private", contactName: "Test Contact", contactEmail: "amb@example.test", phones: ["08030001299"], baseState: "Kogi" }, [])).toBe(true);
    expect("error" in await A.verifyProvider(viewer({}), ok.id)).toBe(true);
    const v = await A.verifyProvider(admin, ok.id);
    if (!("ok" in v)) throw new Error(v.error);
    expect(v.username).toMatch(/-crew/); expect(v.password?.length).toBeGreaterThan(8);
    const near = await A.nearestAmbulances([6.74, 7.82]);
    expect(near.some((n: { id: string }) => n.id === ok.id)).toBe(true);

    const [p] = await db.select().from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.id, ok.id));
    const [op] = await db.insert(schema.tenants).values({ name: "P7 Lines", slug: "p7-lines", type: "company" }).returning();
    const [veh] = await db.insert(schema.vehicles).values({ tenantId: op.id, plate: "P7-001", seats: 14 }).returning();
    const [route] = await db.insert(schema.routes).values({ tenantId: op.id, name: "P7", origin: "Lokoja", destination: "Abuja", path: [[6.74, 7.8], [7.4, 9.0]], expectedMinutes: 240 }).returning();
    const [trip] = await db.insert(schema.trips).values({ tenantId: op.id, routeId: route.id, vehicleId: veh.id, code: "SC-P7AMB", scheduledAt: new Date(), status: "departed", fareKobo: 1 }).returning();
    await db.insert(schema.passengers).values({ tripId: trip.id, nameEnc: "x", seatNo: 1 } as never).catch(() => undefined);
    const [inc] = await db.insert(schema.incidents).values({ tripId: trip.id, vehicleId: veh.id, tenantId: op.id, trigger: "panic", severity: "high", ackDeadline: new Date(Date.now() + 120_000), lat: 7.85, lon: 6.75 } as never).returning();
    const opV = viewer({ user: admin.user, isSuperAdmin: true });
    const d = await A.dispatchAmbulance(opV, inc.id, ok.id, { note: "Two hurt" });
    expect("error" in d).toBe(false);
    const [crewUser] = await db.select().from(schema.users).where(eq(schema.users.username, v.username!));
    const crew = viewer({ user: { id: crewUser.id } as Viewer["user"], memberships: [m("ambulance", p.tenantId!)] });
    const { jobs } = await A.crewJobs(crew, { open: true });
    expect(jobs.length).toBe(1);
    expect(JSON.stringify(jobs)).not.toMatch(/nameEnc|phoneEnc/);
    const otherCrew = viewer({ user: { id: "crew2" } as Viewer["user"], memberships: [m("ambulance", op.id)] });
    expect((await A.crewJobs(otherCrew, { open: true })).jobs.length).toBe(0);
    const jobId = jobs[0].id;
    expect("error" in (await A.crewRespond(crew, jobId, true) as object)).toBe(false);
    expect("error" in (await A.crewStatus(crew, jobId, "en_route") as object)).toBe(false);
    expect((await A.incidentAmbulances(inc.id))[0]).toBeTruthy();
  });
});
