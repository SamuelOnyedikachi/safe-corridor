/**
 * Demo accounts for the end-to-end walkthrough (docs/test-walkthrough.md): `npm run db:seed:demo`.
 *
 * - Every account uses ONE password read from DEMO_ACCOUNT_PASSWORD. It is never stored in the repo and never printed.
 *   The script refuses to run without it (and with one shorter than 10 characters).
 * - Idempotent: re-running updates the same accounts (and re-sets the password hash, so changing the variable and re-running
 *   changes the password). Accounts are flagged is_demo, so Admin → Staff accounts can disable them all in one click.
 * - Demo accounts are not forced to change the password. If REQUIRE_2FA is on, staff roles that need two-step sign-in will
 *   still be asked to set it up on first sign-in (that rule is not relaxed for demo accounts).
 * - All people are fictional; phone numbers are in a synthetic range. No real passenger data.
 * - Data lives in its own demo organisations and demo parks (slug prefix sc-demo-), so real parks and operators are untouched.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { randomInt } from "crypto";
import { db, schema, sql as pg } from "@/db";
import { hashPassword, passwordProblem } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { pointAlong, bearing, pathLengthM, type LngLat } from "@/lib/geo";
import { TOWNS } from "@/lib/towns";
import { seedBase } from "./base";
import type { Role } from "@/lib/auth";

export const DEMO_DOMAIN = "collab.name.ng";
const mail = (short: string) => `${short}.sc@${DEMO_DOMAIN}`;

type Acc = { short: string; name: string; tenant?: string; role?: Role; superAdmin?: boolean; passenger?: boolean; phone?: string };
/** shortname → role. Emails are <short>.sc@collab.name.ng; usernames are <short>.sc. */
export const DEMO_ACCOUNTS: Acc[] = [
  { short: "superadmin", name: "Demo Super Admin", tenant: "platform", role: "corridor_admin", superAdmin: true },
  { short: "central", name: "Demo Central Desk", tenant: "platform", role: "central_operator" },
  { short: "corridor", name: "Demo Corridor Admin", tenant: "platform", role: "corridor_admin" },
  { short: "finance", name: "Demo Finance Officer", tenant: "platform", role: "finance" },
  { short: "owner", name: "Demo Operator Admin", tenant: "sc-demo-lines", role: "owner_admin" },
  { short: "control", name: "Demo Control Operator", tenant: "sc-demo-lines", role: "control_operator" },
  { short: "clerk", name: "Demo Park Clerk (Garrison)", tenant: "sc-demo-lines", role: "park_clerk" },
  { short: "parkmgr", name: "Demo Park Manager (Utako)", tenant: "sc-demo-utako-authority", role: "park_manager" },
  { short: "driver1", name: "Demo Driver One", tenant: "sc-demo-lines", role: "driver", phone: "2348030009001" },
  { short: "driver2", name: "Demo Driver Two", tenant: "sc-demo-lines", role: "driver", phone: "2348030009002" },
  { short: "driver3", name: "Demo Driver Three", tenant: "sc-demo-shuttle", role: "driver", phone: "2348030009003" },
  { short: "nscdc", name: "Demo NSCDC Officer", tenant: "sc-demo-nscdc", role: "agency_officer" },
  { short: "police", name: "Demo Police Officer", tenant: "sc-demo-police", role: "agency_officer" },
  { short: "frsc", name: "Demo FRSC Officer", tenant: "sc-demo-frsc", role: "agency_officer" },
  { short: "nema", name: "Demo NEMA Officer", tenant: "sc-demo-nema", role: "agency_officer" },
  { short: "passenger1", name: "Demo Passenger One", passenger: true, phone: "2348030009101" },
  { short: "passenger2", name: "Demo Passenger Two", passenger: true, phone: "2348030009102" },
];

const TENANTS: { slug: string; name: string; type: "company" | "park" | "agency"; agencyKind?: string; controlRoom?: string; state?: string }[] = [
  { slug: "sc-demo-lines", name: "Demo Corridor Lines", type: "company", controlRoom: "own", state: "Rivers" },
  { slug: "sc-demo-shuttle", name: "Demo Eastern Shuttle", type: "company", controlRoom: "central", state: "Anambra" },
  { slug: "sc-demo-utako-authority", name: "Demo Utako Park Authority", type: "park", state: "FCT" },
  { slug: "sc-demo-nscdc", name: "Demo NSCDC Command", type: "agency", agencyKind: "nscdc" },
  { slug: "sc-demo-police", name: "Demo Police Command", type: "agency", agencyKind: "police" },
  { slug: "sc-demo-frsc", name: "Demo FRSC Sector Command", type: "agency", agencyKind: "frsc" },
  { slug: "sc-demo-nema", name: "Demo NEMA Zonal Office", type: "agency", agencyKind: "nema" },
];

const GARRISON: LngLat = [7.0498, 4.8156];
const UTAKO: LngLat = [7.4951, 9.0579];
const town = (n: string) => TOWNS.find((t) => t.name === n)!.at as LngLat;
/** Garrison (Port Harcourt) → Owerri → Onitsha → Auchi → Okene → Lokoja → Abuja (Utako). Waypoints only, no routing service needed. */
export const DEMO_PATH: LngLat[] = [GARRISON, town("Owerri"), town("Onitsha"), town("Auchi"), town("Okene"), town("Lokoja"), UTAKO];
export const DEMO_TRIP_CODE_PREFIX = "SC-DEMO";

export async function seedDemoAccounts(env: Record<string, string | undefined> = process.env) {
  const pw = env.DEMO_ACCOUNT_PASSWORD ?? "";
  if (!pw) throw new Error("DEMO_ACCOUNT_PASSWORD is not set. Set it (in Coolify: Environment Variables) and run again. Nothing was changed.");
  const weak = passwordProblem(pw);
  if (weak) throw new Error(`DEMO_ACCOUNT_PASSWORD is too weak: ${weak}`);
  await seedBase();
  const [platform] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "platform"));
  const tid: Record<string, string> = { platform: platform.id };
  for (const t of TENANTS) {
    const [row] = await db.insert(schema.tenants).values({ slug: t.slug, name: t.name, type: t.type, isDemo: true, agencyKind: t.agencyKind ?? null, coverageStates: [], controlRoom: t.controlRoom ?? "auto", state: t.state ?? null })
      .onConflictDoUpdate({ target: schema.tenants.slug, set: { name: t.name, isDemo: true, agencyKind: t.agencyKind ?? null, status: "active" } }).returning();
    tid[t.slug] = row.id;
  }

  const hash = await hashPassword(pw);
  const uid: Record<string, string> = {};
  for (const a of DEMO_ACCOUNTS) {
    const email = mail(a.short), username = `${a.short}.sc`;
    const [clash] = a.phone ? await db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users).where(eq(schema.users.phone, a.phone)) : [];
    const phone = a.phone && (!clash || clash.email === email) ? a.phone : null;
    const [u] = await db.insert(schema.users).values({ username, email, displayName: a.name, passwordHash: hash, isSuperAdmin: !!a.superAdmin, isDemo: true, mustChangePassword: false, accountType: a.passenger ? "passenger" : "staff", phone })
      .onConflictDoUpdate({ target: schema.users.username, set: { email, displayName: a.name, passwordHash: hash, isSuperAdmin: !!a.superAdmin, isDemo: true, mustChangePassword: false, status: "active", phone } }).returning();
    uid[a.short] = u.id;
    if (a.tenant && a.role) await db.insert(schema.memberships).values({ userId: u.id, tenantId: tid[a.tenant], role: a.role }).onConflictDoNothing();
  }

  // Demo parks (own rows; the Utako one belongs to the demo park authority, so scan-out and missing-passenger checks apply only to demo trips).
  const park = async (name: string, at: LngLat, state: string, authority: string | null) => {
    const [hit] = await db.select().from(schema.parks).where(and(eq(schema.parks.tenantId, tid["sc-demo-lines"]), eq(schema.parks.name, name)));
    if (hit) { await db.update(schema.parks).set({ authorityTenantId: authority, lat: at[1], lon: at[0], radiusM: 400 }).where(eq(schema.parks.id, hit.id)); return hit.id; }
    const [p] = await db.insert(schema.parks).values({ tenantId: tid["sc-demo-lines"], name, lat: at[1], lon: at[0], radiusM: 400, state, zone: state === "FCT" ? "NC" : "SS", authorityTenantId: authority }).returning();
    return p.id;
  };
  const garrison = await park("Garrison Park (demo)", GARRISON, "Rivers", null);
  const utako = await park("Utako Motor Park (demo)", UTAKO, "FCT", tid["sc-demo-utako-authority"]);

  const route = async (tenant: string) => {
    const [hit] = await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, tid[tenant]), eq(schema.routes.originParkId, garrison), eq(schema.routes.destParkId, utako)));
    const vals = { tenantId: tid[tenant], name: "Garrison – Utako (demo)", origin: "Garrison Park (demo)", destination: "Utako Motor Park (demo)", originParkId: garrison, destParkId: utako, path: DEMO_PATH, bufferM: 3000, expectedMinutes: 600, fareKobo: 4_500_000, source: "waypoints" };
    if (hit) { await db.update(schema.routes).set(vals).where(eq(schema.routes.id, hit.id)); return hit.id; }
    return (await db.insert(schema.routes).values(vals).returning())[0].id;
  };
  const routeA = await route("sc-demo-lines"), routeB = await route("sc-demo-shuttle");

  const vehicle = async (tenant: string, plate: string, model: string, seats: number) => {
    const [hit] = await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.tenantId, tid[tenant]), eq(schema.vehicles.plate, plate)));
    if (hit) return hit.id;
    const y = new Date().getFullYear() + 1;
    return (await db.insert(schema.vehicles).values({ tenantId: tid[tenant], plate, model, seats, kind: "bus", color: "White", year: y - 3, insuranceExpires: `${y}-12-31`, roadworthinessExpires: `${y}-12-31` }).returning())[0].id;
  };
  const v1 = await vehicle("sc-demo-lines", "DEMO-101-SC", "Toyota Hiace", 14);
  const v2 = await vehicle("sc-demo-lines", "DEMO-102-SC", "Toyota Hiace", 14);
  const v3 = await vehicle("sc-demo-shuttle", "DEMO-201-SC", "Toyota Coaster", 18);

  // Driver records. PINs: from DEMO_CANCEL_PIN / DEMO_DURESS_PIN if set; otherwise random, set once on creation and printed once.
  const printed: string[] = [];
  for (const [short, tenant] of [["driver1", "sc-demo-lines"], ["driver2", "sc-demo-lines"], ["driver3", "sc-demo-shuttle"]] as const) {
    const [hit] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, uid[short]));
    const envCancel = env.DEMO_CANCEL_PIN, envDuress = env.DEMO_DURESS_PIN;
    for (const p of [envCancel, envDuress]) if (p && !/^\d{4,6}$/.test(p)) throw new Error("DEMO_CANCEL_PIN / DEMO_DURESS_PIN must be 4–6 digits.");
    if (envCancel && envDuress && envCancel === envDuress) throw new Error("DEMO_CANCEL_PIN and DEMO_DURESS_PIN must differ.");
    const y = new Date().getFullYear() + 2;
    if (!hit) {
      const cancel = envCancel ?? String(randomInt(1000, 9999)); let duress = envDuress ?? String(randomInt(1000, 9999));
      while (duress === cancel) duress = String(randomInt(1000, 9999));
      await db.insert(schema.drivers).values({ userId: uid[short], tenantId: tid[tenant], licenseNo: `DEMO-LIC-${short.slice(-1)}`, licenseExpires: `${y}-06-30`, bloodGroup: "O+", cancelPinHash: await hashPassword(cancel), duressPinHash: await hashPassword(duress) });
      if (!envCancel || !envDuress) printed.push(`${mail(short)}: cancel PIN ${cancel}, duress PIN ${duress}`);
    } else if (envCancel && envDuress) {
      await db.update(schema.drivers).set({ cancelPinHash: await hashPassword(envCancel), duressPinHash: await hashPassword(envDuress) }).where(eq(schema.drivers.userId, uid[short]));
    }
  }

  // Trips. Trip 1 (driver1) is the walkthrough trip: boarding at Garrison, ready for passengers. A new one is created when the
  // previous demo trip has departed. Trips 2 and 3 are already on the road near Okene, 2–3 km apart, so a panic on trip 2 warns trip 3.
  const now = Date.now();
  const freshCode = async () => {
    for (;;) {
      const c = `${DEMO_TRIP_CODE_PREFIX}-${randomInt(1000, 9999)}`;
      if (!(await db.select({ id: schema.trips.id }).from(schema.trips).where(eq(schema.trips.code, c))).length) return c;
    }
  };
  const openDemo = await db.select().from(schema.trips).where(and(eq(schema.trips.vehicleId, v1), inArray(schema.trips.status, ["scheduled", "boarding"]), isNull(schema.trips.manifestClosedAt)));
  let trip1 = openDemo[0];
  if (!trip1) {
    [trip1] = await db.insert(schema.trips).values({ tenantId: tid["sc-demo-lines"], routeId: routeA, vehicleId: v1, driverUserId: uid.driver1, parkId: garrison, destParkId: utako, fareKobo: 4_500_000, code: await freshCode(), scheduledAt: new Date(now + 90 * 60_000), status: "boarding" }).returning();
  }
  const onRoad = async (vehicleId: string, tenant: string, routeId: string, driver: string, progress: number) => {
    const live = await db.select().from(schema.trips).where(and(eq(schema.trips.vehicleId, vehicleId), eq(schema.trips.status, "departed")));
    const pos = pointAlong(DEMO_PATH, progress), next = pointAlong(DEMO_PATH, Math.min(1, progress + 0.005));
    const vals = { lastLat: pos[1], lastLon: pos[0], lastHeading: bearing(pos, next), lastSpeedKph: 72, lastFixAt: new Date(), progress, offRouteM: 30 };
    if (live[0]) { await db.update(schema.trips).set(vals).where(eq(schema.trips.id, live[0].id)); return live[0]; }
    const departedAt = new Date(now - Math.round(600 * progress) * 60_000);
    const [t] = await db.insert(schema.trips).values({ tenantId: tid[tenant], routeId, vehicleId, driverUserId: uid[driver], parkId: garrison, destParkId: utako, fareKobo: 4_500_000, code: await freshCode(), scheduledAt: departedAt, departedAt, status: "departed", ...vals }).returning();
    const pts = [];
    for (let k = 0; k <= 12; k++) { const p = pointAlong(DEMO_PATH, (progress * k) / 12); pts.push({ vehicleId, tripId: t.id, at: new Date(departedAt.getTime() + ((now - departedAt.getTime()) * k) / 12), lat: p[1], lon: p[0], speedKph: 70, heading: vals.lastHeading, source: "phone" }); }
    await db.insert(schema.positions).values(pts);
    return t;
  };
  const len = pathLengthM(DEMO_PATH);
  const trip2 = await onRoad(v2, "sc-demo-lines", routeA, "driver2", 0.66);
  const trip3 = await onRoad(v3, "sc-demo-shuttle", routeB, "driver3", 0.66 - 2500 / len);

  // Passengers (fictional). passenger1 rides trip 2 (on the road: ticket + SOS). passenger2 has a self-reported travel.
  const pax = async (tripId: string, seat: number, name: string, phone: string | null, extra: Partial<typeof schema.passengers.$inferInsert> = {}) => {
    const [hit] = await db.select({ id: schema.passengers.id }).from(schema.passengers).where(and(eq(schema.passengers.tripId, tripId), eq(schema.passengers.seatNo, seat)));
    if (hit) return hit.id;
    const nok = `23480300099${String(seat).padStart(2, "0")}`;
    const [p] = await db.insert(schema.passengers).values({ tripId, seatNo: seat, nameEnc: encrypt(name), phoneEnc: phone ? encrypt(phone) : null, phoneHash: phone ? hmac(phone, "phone") : null, nokNameEnc: encrypt(`Next of kin of ${name.split(" ").pop()}`), nokPhoneEnc: encrypt(nok), nokRelationship: "sibling", ageBand: "adult", verificationLevel: 1, checks: phone ? { phonePresent: true } : {}, boardingStatus: "boarded", boardedAt: new Date(), farePaidKobo: 4_500_000, paymentMethod: "cash", source: "staff", ...extra }).returning({ id: schema.passengers.id });
    return p.id;
  };
  await pax(trip2.id, 1, "Demo Passenger One", "2348030009101");
  for (let s = 2; s <= 6; s++) await pax(trip2.id, s, `Demo Rider ${s}`, `234803000920${s}`);
  for (let s = 1; s <= 4; s++) await pax(trip3.id, s, `Demo Shuttle Rider ${s}`, `234803000930${s}`);
  const p2 = "2348030009102";
  const [report] = await db.select({ id: schema.travelReports.id }).from(schema.travelReports).where(eq(schema.travelReports.phoneHash, hmac(p2, "phone")));
  if (!report) await db.insert(schema.travelReports).values({ phoneHash: hmac(p2, "phone"), nameEnc: encrypt("Demo Passenger Two"), phoneEnc: encrypt(p2), nokNameEnc: encrypt("Next of kin of Two"), nokPhoneEnc: encrypt("2348030009988"), plate: "DEMO-999-XX", travelDate: new Date(now - 86_400_000).toISOString().slice(0, 10), seat: "5", notes: "Self-reported demo travel (park not on the platform)." });

  const { seedDemoAi } = await import("./demo-ai");
  await seedDemoAi({ tid, uid, routeA, routeB, v1, v2, v3, garrison, utako, trip2, trip3, path: DEMO_PATH });
  console.log(`[demo-accounts] ${DEMO_ACCOUNTS.length} demo accounts ready (emails <name>.sc@${DEMO_DOMAIN}); password = DEMO_ACCOUNT_PASSWORD (not printed).`);
  console.log(`[demo-accounts] walkthrough trip ${trip1.code} is boarding at Garrison Park (demo) → Utako Motor Park (demo). On the road: ${trip2.code} (driver2) and ${trip3.code} (driver3, ~2.5 km behind).`);
  if (printed.length) console.log(`[demo-accounts] driver PINs (shown once; set DEMO_CANCEL_PIN and DEMO_DURESS_PIN to choose them):\n  ${printed.join("\n  ")}`);
  return { tenants: tid, users: uid, trips: { boarding: trip1.id, onRoad: trip2.id, behind: trip3.id }, codes: { boarding: trip1.code, onRoad: trip2.code, behind: trip3.code } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { await seedDemoAccounts(); }
  catch (e) { console.error(`[demo-accounts] ${(e as Error).message}`); process.exitCode = 1; }
  finally { await pg.end({ timeout: 5 }); }
}
