import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { encrypt, hmac, decrypt } from "@/lib/crypto";
import { nokNameFor, isPlaceholderNok } from "@/seed/nok-names";
import type { PassengerChecks } from "@/db/schema";

/**
 * Fills empty manifests on simulated (is_demo) trips and replaces leftover "Next of kin of …" placeholders.
 * Idempotent: trips that already have passengers are left alone; only placeholder next-of-kin names are rewritten.
 * Called from the boot seed, the web-server startup, when the map simulation is first created, and after the worker
 * turns a vehicle around or starts a scheduled demo departure.
 */

const FIRST = ["Chinedu", "Aisha", "Tunde", "Ngozi", "Ibrahim", "Funke", "Emeka", "Halima", "Segun", "Amaka", "Musa", "Bisi", "Obinna", "Zainab", "Kunle", "Chioma", "Yusuf", "Adaeze", "Blessing", "Ifeanyi", "Hauwa", "Kayode", "Chisom", "Umar"];
const LAST = ["Okafor", "Bello", "Adeyemi", "Eze", "Abubakar", "Ogunleye", "Nwosu", "Danjuma", "Afolabi", "Umeh", "Garba", "Olatunji", "Okeke", "Musa", "Udoh", "Bakare", "Obi", "Adebayo"];
const REL = ["Sister", "Brother", "Wife", "Husband", "Mother", "Father", "Friend", "Sibling"];

/** Deterministic 0–1, same mix as the map simulation, so a trip keeps the same passenger count on every run. */
export function hash01(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

/** How many seats to fill: 60–100% of capacity, at least one, never more than the vehicle's seats. */
export function seatsFilled(key: string, seats: number): number {
  const n = Math.max(1, Math.floor(seats) || 14);
  return Math.max(1, Math.min(n, Math.round(n * (0.6 + hash01(key) * 0.4))));
}

const syntheticPhone = (key: string, salt: number) => {
  const n = Math.floor(hash01(`${key}:${salt}`) * 69_999_999);
  return `23480${String(30_000_000 + n).slice(0, 8)}`;
};

function personName(key: string, salt: number): string {
  const a = Math.floor(hash01(`${key}:fn:${salt}`) * FIRST.length);
  const b = Math.floor(hash01(`${key}:ln:${salt}`) * LAST.length);
  return `${FIRST[a]} ${LAST[b]}`;
}

function passengerRow(tripId: string, seatNo: number, status: string, fareKobo: number | null): typeof schema.passengers.$inferInsert {
  const key = `${tripId}:${seatNo}`;
  const name = personName(key, 1);
  const hasPhone = hash01(`${key}:ph`) > 0.18;
  const phone = syntheticPhone(key, 2);
  const nokPhone = syntheticPhone(key, 3);
  const hasNin = hash01(`${key}:nin`) > 0.65;
  const nin = hasNin ? String(100_000_00000 + Math.floor(hash01(`${key}:ninv`) * 89_999_99999)).slice(0, 11) : null;
  const otp = hasPhone && hash01(`${key}:otp`) > 0.55;
  const nokCall = hash01(`${key}:nokc`) > 0.4;
  const level = hasNin && hash01(`${key}:l3`) > 0.4 ? 3 : otp ? 2 : nokCall ? 1 : 0;
  const checks: PassengerChecks = {
    ...(hasPhone ? { phonePresent: true } : {}),
    ...(nokCall ? { nokCall: { at: new Date().toISOString() } } : {}),
    ...(otp ? { phoneOtp: { at: new Date().toISOString() } } : {}),
    ...(hasNin && level >= 3 ? { nin: { status: "verified" as const, at: new Date().toISOString(), provider: "seed" } } : {}),
  };
  const child = hash01(`${key}:age`) > 0.92 && seatNo > 1;
  const departing = status === "departed" || status === "arrived" || status === "delayed";
  const booked = status === "boarding" && hash01(`${key}:brd`) > 0.85;
  return {
    tripId, seatNo, nameEnc: encrypt(name),
    phoneEnc: hasPhone ? encrypt(phone) : null, phoneHash: hasPhone ? hmac(phone, "phone") : null,
    nokNameEnc: encrypt(nokNameFor(name)), nokPhoneEnc: encrypt(nokPhone),
    nokRelationship: REL[Math.floor(hash01(`${key}:rel`) * REL.length)]!,
    verificationLevel: level, ninVerified: level >= 3,
    ninEnc: nin ? encrypt(nin) : null, ninHash: nin ? hmac(nin, "nin") : null,
    ageBand: child ? "child" : "adult", guardianSeat: child ? seatNo - 1 : null,
    farePaidKobo: fareKobo, paymentMethod: "cash", source: "staff",
    boardingStatus: departing || !booked ? "boarded" : "booked",
    boardedAt: departing || !booked ? new Date() : null,
    checks,
  };
}

const LIVE = ["boarding", "departed", "arrived"] as const;

/** Boarding, on-the-road and arrived trips on demo organisations that still have no passengers. */
export async function fillEmptyDemoManifests(): Promise<{ trips: number; passengers: number }> {
  const list = await db.select({
    id: schema.trips.id, status: schema.trips.status, seats: schema.vehicles.seats, fareKobo: schema.trips.fareKobo,
  }).from(schema.trips)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(
      eq(schema.tenants.isDemo, true),
      inArray(schema.trips.status, [...LIVE]),
      sql`not exists (select 1 from passengers p where p.trip_id = ${schema.trips.id})`,
    ));
  if (!list.length) return { trips: 0, passengers: 0 };
  const values: (typeof schema.passengers.$inferInsert)[] = [];
  for (const t of list) {
    const n = seatsFilled(t.id, Number(t.seats) || 14);
    for (let s = 1; s <= n; s++) values.push(passengerRow(t.id, s, t.status, t.fareKobo ?? 4_500_000));
  }
  for (let i = 0; i < values.length; i += 200) {
    await db.insert(schema.passengers).values(values.slice(i, i + 200)).onConflictDoNothing();
  }
  return { trips: list.length, passengers: values.length };
}

/** Rewrites next-of-kin names that still use the old "Next of kin of …" placeholder, on any trip (demo or not). */
export async function repairPlaceholderNok(): Promise<number> {
  const rows = await db.select({ id: schema.passengers.id, nameEnc: schema.passengers.nameEnc, nokNameEnc: schema.passengers.nokNameEnc }).from(schema.passengers);
  const patch: { id: string; nokNameEnc: string }[] = [];
  for (const p of rows) {
    let nok = "";
    try { nok = decrypt(p.nokNameEnc); } catch { continue; }
    if (!isPlaceholderNok(nok)) continue;
    let name = p.id;
    try { name = decrypt(p.nameEnc) || p.id; } catch { /* keep id */ }
    patch.push({ id: p.id, nokNameEnc: encrypt(nokNameFor(name)) });
  }
  for (const u of patch) await db.update(schema.passengers).set({ nokNameEnc: u.nokNameEnc }).where(eq(schema.passengers.id, u.id));
  const reports = await db.select({ id: schema.travelReports.id, nameEnc: schema.travelReports.nameEnc, nokNameEnc: schema.travelReports.nokNameEnc }).from(schema.travelReports);
  let extra = 0;
  for (const r of reports) {
    if (!r.nokNameEnc) continue;
    let nok = "";
    try { nok = decrypt(r.nokNameEnc); } catch { continue; }
    if (!isPlaceholderNok(nok)) continue;
    let name = r.id;
    try { name = decrypt(r.nameEnc ?? "") || r.id; } catch { /* keep id */ }
    await db.update(schema.travelReports).set({ nokNameEnc: encrypt(nokNameFor(name)) }).where(eq(schema.travelReports.id, r.id));
    extra++;
  }
  return patch.length + extra;
}

/** Boot / startup hook: fill empty demo manifests, then repair leftover placeholders. Safe to run on every deploy. */
export async function seedDemoManifests(): Promise<{ trips: number; passengers: number; nokFixed: number }> {
  const filled = await fillEmptyDemoManifests();
  const nokFixed = await repairPlaceholderNok();
  if (filled.trips || nokFixed) console.log(`[seed] manifests: filled ${filled.trips} empty demo trips (${filled.passengers} passengers); rewrote ${nokFixed} next-of-kin placeholders`);
  else console.log("[seed] manifests: already complete");
  return { ...filled, nokFixed };
}
