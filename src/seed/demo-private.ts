/**
 * Demo for private travel and ambulances (called by `npm run db:seed:demo`; all people and numbers are fictional):
 *  - traveller.sc (Chiamaka Obi, passenger account): her own car, two companions, an interstate trip under way from Ikeja
 *    (Lagos) to Abuja Municipal (FCT) on the real Lagos – Ibadan – Ilorin – Abuja road with a live track, and two past trips.
 *  - ambulance.sc: crew login of a verified (fictional) ambulance service based in Lokoja, for the Ambulance app.
 * Idempotent (rows found by seed_key / username / slug). The password is the shared DEMO_ACCOUNT_PASSWORD hash passed in.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { db, schema } from "@/db";
import { encrypt, hmac } from "@/lib/crypto";
import { bearing, pathLengthM, pointAlong, type LngLat } from "@/lib/geo";
import { toE164Ng } from "@/lib/phone";
import { placeCentre } from "@/lib/areas";
import { privateTenantId } from "@/lib/privateTrips";
import { tripCode } from "@/lib/codes";
import ROUTES from "@/lib/demo/routes.json";

export const TRAVELLER = { username: "traveller.sc", name: "Chiamaka Obi", phone: "2348030009401", nok: { name: "Ifeoma Obi", phone: "2348030009402", rel: "Sister" } };
export const TRAVELLER_CAR = { plate: "LSD-284-KT", model: "Toyota Highlander", color: "Silver", seats: 7 };
export const COMPANIONS = [
  { name: "Tobenna Obi", rel: "Husband", ageBand: "adult", nok: { name: "Ifeoma Obi", phone: "2348030009402" } },
  { name: "Adanna Obi", rel: "Daughter", ageBand: "child", nok: null },
];
export const AMBULANCE = { username: "ambulance.sc", name: "Usman Abdullahi", org: "Confluence Rapid Response Ambulance", slug: "sc-demo-ambulance", phones: ["2348030009501", "2348030009502"] };

const fresh = async () => { for (;;) { const c = tripCode(); if (!(await db.select({ id: schema.trips.id }).from(schema.trips).where(eq(schema.trips.code, c))).length) return c; } };

export async function seedDemoPrivate(hash: string, mail: (s: string) => string) {
  const now = Date.now();
  const phoneHash = hmac(TRAVELLER.phone, "phone");
  const [u] = await db.insert(schema.users).values({ username: TRAVELLER.username, email: mail("traveller"), displayName: TRAVELLER.name, passwordHash: hash, isDemo: true, mustChangePassword: false, accountType: "passenger", phone: toE164Ng(TRAVELLER.phone) })
    .onConflictDoUpdate({ target: schema.users.username, set: { displayName: TRAVELLER.name, passwordHash: hash, isDemo: true, mustChangePassword: false, status: "active", phone: toE164Ng(TRAVELLER.phone) } }).returning({ id: schema.users.id });
  const prof = { nameEnc: encrypt(TRAVELLER.name), phoneEnc: encrypt(TRAVELLER.phone), nokNameEnc: encrypt(TRAVELLER.nok.name), nokPhoneEnc: encrypt(TRAVELLER.nok.phone), nokRelationship: TRAVELLER.nok.rel, updatedAt: new Date() };
  await db.insert(schema.privateTravellers).values({ phoneHash, ...prof }).onConflictDoUpdate({ target: schema.privateTravellers.phoneHash, set: prof });

  const tid = await privateTenantId();
  const [car] = await db.insert(schema.vehicles).values({ tenantId: tid, plate: TRAVELLER_CAR.plate, kind: "car", model: TRAVELLER_CAR.model, color: TRAVELLER_CAR.color, seats: TRAVELLER_CAR.seats, ownerPhoneHash: phoneHash, seedKey: "demo-private-car" })
    .onConflictDoNothing().returning({ id: schema.vehicles.id });
  const vehicleId = car?.id ?? (await db.select({ id: schema.vehicles.id }).from(schema.vehicles).where(and(eq(schema.vehicles.tenantId, tid), eq(schema.vehicles.plate, TRAVELLER_CAR.plate))))[0].id;
  await db.update(schema.vehicles).set({ ownerPhoneHash: phoneHash, active: true, model: TRAVELLER_CAR.model, color: TRAVELLER_CAR.color, seedKey: "demo-private-car" }).where(eq(schema.vehicles.id, vehicleId));

  const have = await db.select({ id: schema.privateCompanions.id }).from(schema.privateCompanions).where(eq(schema.privateCompanions.phoneHash, phoneHash));
  if (have.length !== COMPANIONS.length) {
    await db.delete(schema.privateCompanions).where(eq(schema.privateCompanions.phoneHash, phoneHash));
    for (const c of COMPANIONS) await db.insert(schema.privateCompanions).values({ phoneHash, nameEnc: encrypt(c.name), relationship: c.rel, ageBand: c.ageBand, nokNameEnc: c.nok ? encrypt(c.nok.name) : null, nokPhoneEnc: c.nok ? encrypt(c.nok.phone) : null });
  }

  // The real road (OSRM geometry committed in routes.json): Lagos → Ibadan → Ogbomoso → Ilorin → Abuja.
  const road = (ROUTES as unknown as { stops: string[]; path: LngLat[] }[]).find((r) => r.stops.join(">") === "Lagos>Ibadan>Ogbomoso>Ilorin>Abuja")!.path;
  const from = placeCentre("Lagos", "Ikeja")!, to = placeCentre("Federal Capital Territory", "Abuja Municipal")!;
  const path: LngLat[] = [from, ...road, to];
  const km = pathLengthM(path) / 1000;

  const blank = encrypt("");
  const makeTrip = async (key: string, o: { origin: string; dest: string; originState: string; originLga: string; destState: string; destLga: string; path: LngLat[]; departedAt: Date; progress: number; arrivedAt: Date | null; eta: Date; companions: number }) => {
    const [old] = await db.select().from(schema.trips).where(eq(schema.trips.seedKey, key));
    if (old && key !== "demo-private-active") return old;
    if (old && old.status === "departed") {
      // Re-running the seed keeps the trip under way while it is still believable; once its ETA is close it is closed as arrived
      // (moved to history) and a fresh one starts, so the overdue alarm does not fire on the demo account.
      const [pt] = await db.select().from(schema.privateTrips).where(eq(schema.privateTrips.tripId, old.id));
      if (pt && pt.expectedArrivalAt.getTime() > now + 60 * 60_000) return old;
      await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "traveller" }).where(eq(schema.trips.id, old.id));
      await db.update(schema.privateTrips).set({ endedAt: new Date() }).where(eq(schema.privateTrips.tripId, old.id));
    }
    if (old) await db.update(schema.trips).set({ seedKey: `${key}-ended-${old.id.slice(0, 8)}` }).where(eq(schema.trips.id, old.id));
    const minutes = Math.round((o.eta.getTime() - o.departedAt.getTime()) / 60_000);
    const [route] = await db.insert(schema.routes).values({ tenantId: tid, name: `${o.origin} → ${o.dest} (private)`, origin: o.origin, destination: o.dest, path: o.path, bufferM: 3000, expectedMinutes: minutes, source: "private", active: false }).returning({ id: schema.routes.id });
    const pos = pointAlong(o.path, o.progress), next = pointAlong(o.path, Math.min(1, o.progress + 0.004));
    const live = !o.arrivedAt;
    const [t] = await db.insert(schema.trips).values({
      tenantId: tid, vehicleId, routeId: route.id, code: await fresh(), status: live ? "departed" : "arrived", kind: "private", seedKey: key,
      scheduledAt: o.departedAt, departedAt: o.departedAt, manifestClosedAt: o.departedAt, arrivedAt: o.arrivedAt, arrivedBy: o.arrivedAt ? "geofence" : null,
      lastLat: pos[1], lastLon: pos[0], lastHeading: bearing(pos, next), lastSpeedKph: live ? 84 : 0, lastFixAt: live ? new Date(now - 20_000) : o.arrivedAt, progress: o.progress, offRouteM: 40,
    }).returning();
    await db.insert(schema.passengers).values({ tripId: t.id, seatNo: 1, nameEnc: prof.nameEnc, phoneEnc: prof.phoneEnc, phoneHash, nokNameEnc: prof.nokNameEnc, nokPhoneEnc: prof.nokPhoneEnc, nokRelationship: TRAVELLER.nok.rel, ageBand: "adult", checks: { phonePresent: true }, verificationLevel: 1, boardingStatus: "boarded", boardedAt: o.departedAt, source: "private" });
    for (let k = 0; k < o.companions; k++) {
      const c = COMPANIONS[k]!;
      await db.insert(schema.passengers).values({ tripId: t.id, seatNo: k + 2, nameEnc: encrypt(c.name), nokNameEnc: c.nok ? encrypt(c.nok.name) : blank, nokPhoneEnc: c.nok ? encrypt(c.nok.phone) : blank, nokRelationship: c.rel, ageBand: c.ageBand, boardingStatus: "boarded", boardedAt: o.departedAt, source: "private" });
    }
    // The track: a fix every ~2 minutes from departure to now (or to arrival).
    const end = o.arrivedAt?.getTime() ?? now - 20_000, n = Math.max(12, Math.min(240, Math.round((end - o.departedAt.getTime()) / 120_000)));
    const pts = [];
    for (let k = 0; k <= n; k++) { const f = (o.progress * k) / n, p = pointAlong(o.path, f), q = pointAlong(o.path, Math.min(1, f + 0.003)); pts.push({ vehicleId, tripId: t.id, at: new Date(o.departedAt.getTime() + ((end - o.departedAt.getTime()) * k) / n), lat: p[1], lon: p[0], speedKph: 70 + ((k * 7) % 25), heading: bearing(p, q), source: "phone" }); }
    for (let i = 0; i < pts.length; i += 500) await db.insert(schema.positions).values(pts.slice(i, i + 500));
    await db.insert(schema.privateTrips).values({
      tripId: t.id, phoneHash, originState: o.originState, originLga: o.originLga, originLabel: o.origin, destState: o.destState, destLga: o.destLga, destLabel: o.dest,
      destLat: o.path[o.path.length - 1][1], destLon: o.path[o.path.length - 1][0], expectedArrivalAt: o.eta, checkinEveryMin: 60, lastCheckinAt: new Date(live ? now - 25 * 60_000 : o.departedAt.getTime()), endedAt: o.arrivedAt,
    });
    return t;
  };

  // Under way: left Ikeja 4 h 10 min ago, about 48% of the way (past Ogbomoso, before Ilorin), due in Abuja in about 4 h 30 min.
  const dep = new Date(now - 250 * 60_000);
  const active = await makeTrip("demo-private-active", { origin: "Ikeja, Lagos", dest: "Abuja Municipal, FCT", originState: "Lagos", originLga: "Ikeja", destState: "Federal Capital Territory", destLga: "Abuja Municipal", path, departedAt: dep, progress: 0.48, arrivedAt: null, eta: new Date(now + 270 * 60_000), companions: 2 });
  // History: Abuja → Lagos three weeks ago (same road, reversed) and Lagos → Ibadan last week.
  const back = [...path].reverse();
  const d1 = new Date(now - 21 * 86_400_000 - 3 * 3_600_000);
  await makeTrip("demo-private-h1", { origin: "Abuja Municipal, FCT", dest: "Ikeja, Lagos", originState: "Federal Capital Territory", originLga: "Abuja Municipal", destState: "Lagos", destLga: "Ikeja", path: back, departedAt: d1, progress: 1, arrivedAt: new Date(d1.getTime() + Math.round(km / 78 * 60) * 60_000), eta: new Date(d1.getTime() + 9 * 3_600_000), companions: 1 });
  const ib = (ROUTES as unknown as { stops: string[]; path: LngLat[] }[]).find((r) => r.stops.join(">") === "Lagos>Sagamu>Ibadan")!.path;
  const d2 = new Date(now - 8 * 86_400_000 - 5 * 3_600_000);
  await makeTrip("demo-private-h2", { origin: "Ikeja, Lagos", dest: "Ibadan North, Oyo", originState: "Lagos", originLga: "Ikeja", destState: "Oyo", destLga: "Ibadan North", path: [from, ...ib, placeCentre("Oyo", "Ibadan North")!], departedAt: d2, progress: 1, arrivedAt: new Date(d2.getTime() + 150 * 60_000), eta: new Date(d2.getTime() + 3 * 3_600_000), companions: 0 });

  // Ambulance service (verified) and its crew login.
  const [lok] = [placeCentre("Kogi", "Lokoja")!];
  const [t] = await db.insert(schema.tenants).values({ slug: AMBULANCE.slug, name: AMBULANCE.org, type: "ambulance", isDemo: true, state: "Kogi", phone: AMBULANCE.phones[0], controlRoom: "auto" })
    .onConflictDoUpdate({ target: schema.tenants.slug, set: { name: AMBULANCE.org, isDemo: true, status: "active" } }).returning({ id: schema.tenants.id });
  const [crew] = await db.insert(schema.users).values({ username: AMBULANCE.username, email: mail("ambulance"), displayName: AMBULANCE.name, passwordHash: hash, isDemo: true, mustChangePassword: false, phone: null })
    .onConflictDoUpdate({ target: schema.users.username, set: { displayName: AMBULANCE.name, passwordHash: hash, isDemo: true, mustChangePassword: false, status: "active" } }).returning({ id: schema.users.id });
  await db.insert(schema.memberships).values({ userId: crew.id, tenantId: t.id, role: "ambulance" }).onConflictDoNothing();
  const [prov] = await db.select({ id: schema.ambulanceProviders.id }).from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.tenantId, t.id));
  const vals = {
    tenantId: t.id, orgName: AMBULANCE.org, providerType: "private", contactName: AMBULANCE.name, contactEmail: mail("ambulance"), phones: AMBULANCE.phones, baseState: "Kogi", baseLga: "Lokoja",
    baseAddress: "Ganaja Road junction, Lokoja", baseLat: lok[1], baseLon: lok[0], highways: "Abuja – Benin City; Abuja – Lokoja – Okene", coverageKm: 120, units: 3, is24h: true, licenceNo: "KG/MOH/EMS/2291",
    status: "verified", available: true, isDemo: true, checks: { phoneCall: { at: new Date().toISOString(), by: null, note: "Phone check by the platform team" } }, updatedAt: new Date(),
  };
  if (prov) await db.update(schema.ambulanceProviders).set(vals).where(eq(schema.ambulanceProviders.id, prov.id));
  else await db.insert(schema.ambulanceProviders).values(vals);
  // A pending application, so the verification queue has something to show.
  const [pend] = await db.select({ id: schema.ambulanceProviders.id }).from(schema.ambulanceProviders).where(and(eq(schema.ambulanceProviders.isDemo, true), eq(schema.ambulanceProviders.status, "pending")));
  if (!pend) {
    const ok = placeCentre("Kogi", "Okene")!;
    await db.insert(schema.ambulanceProviders).values({ orgName: "Kogi State Emergency Medical Service, Okene Post", providerType: "government", contactName: "Hauwa Salihu", contactEmail: mail("kogiems"), phones: ["2348030009503"], baseState: "Kogi", baseLga: "Okene", baseLat: ok[1], baseLon: ok[0], highways: "Abuja – Benin City", coverageKm: 80, units: 2, is24h: true, status: "pending", isDemo: true });
  }
  return { traveller: u.id, activeTrip: active, ambulanceUser: crew.id };
}

/** Removes the demo private-travel rows (used by tests). */
export async function removeDemoPrivate() {
  const phoneHash = hmac(TRAVELLER.phone, "phone");
  const trips = await db.select({ id: schema.trips.id, routeId: schema.trips.routeId }).from(schema.trips).where(like(schema.trips.seedKey, "demo-private-%"));
  if (trips.length) { await db.delete(schema.trips).where(inArray(schema.trips.id, trips.map((t) => t.id))); await db.delete(schema.routes).where(inArray(schema.routes.id, trips.map((t) => t.routeId))); }
  await db.delete(schema.privateCompanions).where(eq(schema.privateCompanions.phoneHash, phoneHash));
}
