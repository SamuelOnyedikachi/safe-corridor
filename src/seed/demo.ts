import { eq, inArray } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { hashPassword, passwordProblem } from "@/lib/auth";
import { encrypt, hmac } from "@/lib/crypto";
import { bearing, pathLengthM, pointAlong, type LngLat } from "@/lib/geo";
import { TOWNS } from "@/lib/towns";
import { route as companyRoute } from "@/lib/map/company";
import { raiseIncident, acknowledge, appendEvent } from "@/lib/incidents";
import { seedBase } from "./base";
import { seedDemoGeofences } from "./geofences";

import { DEMO_USERS } from "@/lib/demo/users";
export { DEMO_USERS };
/** Password for map-simulation accounts. Must be set in the environment; there is no default. */
export function demoMapPassword(env: Record<string, string | undefined> = process.env): string {
  const pw = env.DEMO_PASSWORD ?? "";
  if (!pw) throw new Error("DEMO_PASSWORD is not set. Set it in the environment (do not put a password in the repo) and run again. Nothing was changed.");
  const weak = passwordProblem(pw);
  if (weak) throw new Error(`DEMO_PASSWORD is too weak: ${weak}`);
  return pw;
}

const T = (n: string) => TOWNS.find((t) => t.name === n)!.at;

/** A thin polygon around a road segment, used to make demo risk corridors. */
function band(a: LngLat, b: LngLat, w = 0.07): LngLat[] {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * w, ny = (dx / len) * w;
  const r = (p: number[]) => [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))] as LngLat;
  return [r([a[0] + nx, a[1] + ny]), r([b[0] + nx, b[1] + ny]), r([b[0] - nx, b[1] - ny]), r([a[0] - nx, a[1] - ny])];
}

async function roadPath(stops: string[]) {
  const pts = stops.map(T);
  const r = await companyRoute([pts[0], pts[pts.length - 1]]).catch(() => null);
  if (r && r.source === "company") return { path: r.path, source: "company" };
  return { path: pts, source: "waypoints" };
}

const FIRST = ["Chinedu", "Aisha", "Tunde", "Ngozi", "Ibrahim", "Funke", "Emeka", "Halima", "Segun", "Amaka", "Musa", "Bisi", "Obinna", "Zainab", "Kunle", "Chioma", "Yusuf", "Adaeze"];
const LAST = ["Okafor", "Bello", "Adeyemi", "Eze", "Abubakar", "Ogunleye", "Nwosu", "Danjuma", "Afolabi", "Umeh", "Garba", "Olatunji"];
const REL = ["Sister", "Brother", "Wife", "Husband", "Mother", "Father", "Friend"];
const phone = (i: number) => `23480${String(30000000 + i * 7919).slice(0, 8)}`;

export async function seedDemo() {
  await seedBase();
  const exists = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "sunrise-motors"));
  if (exists.length && process.env.DEMO_RESET !== "1") { console.log("[demo] already seeded (set DEMO_RESET=1 to rebuild)"); await seedDemoGeofences(); return; }
  if (exists.length) {
    const ids = (await db.select({ id: schema.tenants.id }).from(schema.tenants).where(inArray(schema.tenants.slug, ["sunrise-motors", "eastline", "frsc-demo"]))).map((x) => x.id);
    await db.delete(schema.incidents).where(inArray(schema.incidents.tenantId, ids));
    await db.delete(schema.trips).where(inArray(schema.trips.tenantId, ids));
    await db.delete(schema.tenants).where(inArray(schema.tenants.id, ids));
    await db.delete(schema.riskCorridors).where(eq(schema.riskCorridors.isDemo, true));
    const demoUsers = (await db.select({ id: schema.users.id }).from(schema.users).where(inArray(schema.users.username, DEMO_USERS))).map((u) => u.id);
    if (demoUsers.length) await db.update(schema.auditLog).set({ actorUserId: null }).where(inArray(schema.auditLog.actorUserId, demoUsers));
    await db.delete(schema.users).where(inArray(schema.users.username, ["central.desk", "sunrise.admin", "sunrise.control", "sunrise.clerk", "eastline.admin", "eastline.clerk", "frsc.officer", "corridor.admin", "driver.emeka", "driver.yusuf", "driver.bayo", "driver.kelechi", "driver.sani"]));
  }
  const [platform] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "platform"));
  const [sunrise, eastline, frsc] = await db.insert(schema.tenants).values([
    { name: "Sunrise Motors", slug: "sunrise-motors", type: "company", state: "Lagos", phone: "2348030000101", settings: { minVerification: 0 }, isDemo: true },
    { name: "Eastline Transport", slug: "eastline", type: "company", state: "Enugu", phone: "2348030000202", isDemo: true },
    { name: "FRSC Sector Command, Abuja", slug: "frsc-demo", type: "agency", state: "FCT", phone: "2348030000303", isDemo: true },
  ]).returning();

  const mapPassword = demoMapPassword();
  const pw = await hashPassword(mapPassword);
  const mk = async (username: string, displayName: string, tenantId: string, role: (typeof schema.roleEnum.enumValues)[number]) => {
    const [u] = await db.insert(schema.users).values({ username, displayName, passwordHash: pw }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId, role });
    return u;
  };
  await mk("central.desk", "Central duty desk", platform.id, "central_operator");
  await mk("corridor.admin", "Corridor analyst", platform.id, "corridor_admin");
  await mk("sunrise.admin", "Sunrise admin", sunrise.id, "owner_admin");
  await mk("sunrise.control", "Sunrise control desk", sunrise.id, "control_operator");
  await mk("sunrise.clerk", "Jibowu park clerk", sunrise.id, "park_clerk");
  await mk("eastline.admin", "Eastline admin", eastline.id, "owner_admin");
  await mk("eastline.clerk", "Enugu park clerk", eastline.id, "park_clerk");
  await mk("frsc.officer", "FRSC duty officer", frsc.id, "agency_officer");
  const pinOf = (key: string, fallback: () => string) => {
    const v = (process.env[key] ?? "").trim();
    if (v && !/^[0-9]{4,6}$/.test(v)) throw new Error(`${key} must be 4–6 digits.`);
    return v || fallback();
  };
  const cancelPin = pinOf("DEMO_CANCEL_PIN", () => String(1000 + Math.floor(Math.random() * 9000)));
  let duressPin = pinOf("DEMO_DURESS_PIN", () => String(1000 + Math.floor(Math.random() * 9000)));
  if (duressPin === cancelPin) duressPin = pinOf("DEMO_DURESS_PIN", () => cancelPin === "9999" ? "8888" : "9999");
  const printedPins = !process.env.DEMO_CANCEL_PIN || !process.env.DEMO_DURESS_PIN;
  const cancel = await hashPassword(cancelPin), duress = await hashPassword(duressPin);
  const drivers: Record<string, string> = {};
  for (const [u, n, t] of [["driver.emeka", "Emeka Obi", sunrise], ["driver.yusuf", "Yusuf Lawal", sunrise], ["driver.bayo", "Bayo Adekunle", sunrise], ["driver.kelechi", "Kelechi Nwankwo", eastline], ["driver.sani", "Sani Musa", eastline]] as const) {
    const user = await mk(u, n, t.id, "driver");
    await db.insert(schema.drivers).values({ userId: user.id, tenantId: t.id, cancelPinHash: cancel, duressPinHash: duress });
    drivers[u] = user.id;
  }

  const [jibowu, enuguPark, utako] = await db.insert(schema.parks).values([
    { tenantId: sunrise.id, name: "Jibowu Park, Lagos", lat: 6.5167, lon: 3.3708, radiusM: 400 },
    { tenantId: eastline.id, name: "Holy Ghost Park, Enugu", lat: 6.4413, lon: 7.4988, radiusM: 400 },
    { tenantId: sunrise.id, name: "Utako Park, Abuja", lat: 9.0667, lon: 7.4378, radiusM: 400 },
  ]).returning();
  await db.insert(schema.parks).values([{ tenantId: eastline.id, name: "Ojota Park, Lagos", lat: 6.5833, lon: 3.3833, radiusM: 400 }]);

  const defs = [
    { tenant: sunrise, key: "le", stops: ["Lagos", "Sagamu", "Ijebu-Ode", "Ore", "Benin City", "Asaba", "Onitsha", "Awka", "Enugu"], mins: 600 },
    { tenant: sunrise, key: "ak", stops: ["Abuja", "Suleja", "Kaduna"], mins: 210 },
    { tenant: sunrise, key: "li", stops: ["Lagos", "Ibadan"], mins: 150 },
    { tenant: eastline, key: "el", stops: ["Enugu", "Awka", "Onitsha", "Asaba", "Benin City", "Ore", "Sagamu", "Lagos"], mins: 600 },
    { tenant: eastline, key: "ea", stops: ["Enugu", "Makurdi", "Lafia", "Keffi", "Abuja"], mins: 540 },
  ];
  const routes: Record<string, { id: string; path: LngLat[] }> = {};
  for (const d of defs) {
    const rp = await roadPath(d.stops);
    const [r] = await db.insert(schema.routes).values({ tenantId: d.tenant.id, name: `${d.stops[0]} – ${d.stops[d.stops.length - 1]}`, origin: d.stops[0], destination: d.stops[d.stops.length - 1], path: rp.path, expectedMinutes: d.mins, bufferM: 1500, source: rp.source }).returning();
    routes[d.key] = { id: r.id, path: rp.path };
    console.log(`[demo] route ${r.name}: ${Math.round(pathLengthM(rp.path) / 1000)} km via ${rp.source}`);
  }

  await db.insert(schema.riskCorridors).values([
    { name: "Abuja–Kaduna highway (Jere–Katari)", severity: "high", polygon: band([7.33, 9.33], [7.42, 10.18], 0.09), signalLossMin: 5, longStopMin: 5, notes: "Kidnapping hotspot on the A2." , isDemo: true },
    { name: "Okene–Lokoja stretch", severity: "high", polygon: band(T("Okene"), T("Lokoja"), 0.08), signalLossMin: 8, longStopMin: 8, activeFromHour: 17, activeToHour: 7, notes: "Night travel risk." , isDemo: true },
    { name: "Benin–Ore expressway", severity: "medium", polygon: band(T("Benin City"), T("Ore"), 0.08), signalLossMin: 10, longStopMin: 12, notes: "Road condition and robbery reports." , isDemo: true },
    { name: "Lafia–Makurdi road", severity: "medium", polygon: band(T("Lafia"), T("Makurdi"), 0.08), signalLossMin: 10, longStopMin: 12, notes: "Simulated risk zone.", isDemo: true },
  ]);

  const veh = await db.insert(schema.vehicles).values([
    { tenantId: sunrise.id, plate: "LSR-412-XA", model: "Toyota Hiace", seats: 14 },
    { tenantId: sunrise.id, plate: "ABJ-883-KD", model: "Toyota Hiace", seats: 14 },
    { tenantId: sunrise.id, plate: "KJA-207-LG", model: "Marcopolo coach", seats: 52 },
    { tenantId: sunrise.id, plate: "LND-559-AA", model: "Toyota Hiace", seats: 14 },
    { tenantId: eastline.id, plate: "ENU-118-EL", model: "Innoson IVM bus", seats: 18 },
    { tenantId: eastline.id, plate: "ENU-342-EL", model: "Toyota Hiace", seats: 14 },
  ]).returning();
  await db.insert(schema.devices).values(veh.slice(0, 5).map((v, i) => ({ vehicleId: v.id, kind: "tracker", identifier: `35${String(1000000000000 + i * 7777777).slice(0, 13)}`, model: i === 2 ? "Teltonika FMC650" : "Teltonika FMC130", protocol: "teltonika", lastSeenAt: new Date() })));

  const now = Date.now();
  let seq = 0;
  const trip = async (o: { tenant: typeof sunrise; v: number; route: string; driver: string; park: string; code: string; status: "boarding" | "departed"; progress?: number; minAgo?: number; offset?: number; staleMin?: number; pax: number }) => {
    const r = routes[o.route];
    const departedAt = o.status === "departed" ? new Date(now - (o.minAgo ?? 60) * 60_000) : null;
    let pos: LngLat | null = null, hd: number | null = null;
    if (o.status === "departed" && o.progress != null) {
      pos = pointAlong(r.path, o.progress); const ahead = pointAlong(r.path, Math.min(1, o.progress + 0.01)); hd = bearing(pos, ahead);
      if (o.offset) pos = [pos[0] + o.offset, pos[1] + o.offset * 0.4];
    }
    const lastFixAt = pos ? new Date(now - (o.staleMin ?? 0.3) * 60_000) : null;
    const [t] = await db.insert(schema.trips).values({
      tenantId: o.tenant.id, vehicleId: veh[o.v].id, driverUserId: drivers[o.driver], routeId: r.id, parkId: o.park, code: o.code, status: o.status,
      scheduledAt: departedAt ?? new Date(now + 40 * 60_000), departedAt, lastLat: pos?.[1] ?? null, lastLon: pos?.[0] ?? null, lastHeading: hd, lastSpeedKph: pos ? 78 : null,
      lastFixAt, progress: o.progress ?? 0, offRouteM: o.offset ? Math.round(o.offset * 111000) : pos ? 40 : null,
    }).returning();
    if (pos && departedAt) {
      const pts = [];
      for (let k = 0; k <= 24; k++) { const f = (o.progress! * k) / 24; const p = k === 24 ? pos : pointAlong(r.path, f); pts.push({ vehicleId: veh[o.v].id, tripId: t.id, at: new Date(departedAt.getTime() + ((lastFixAt!.getTime() - departedAt.getTime()) * k) / 24), lat: p[1], lon: p[0], speedKph: 70 + (k % 5) * 4, heading: hd, source: "tracker" }); }
      await db.insert(schema.positions).values(pts);
    }
    for (let i = 0; i < o.pax; i++) {
      seq++;
      const name = `${FIRST[(seq * 7) % FIRST.length]} ${LAST[(seq * 5) % LAST.length]}`;
      const hasPhone = seq % 4 !== 0;
      const ph = phone(seq), nok = phone(seq + 500);
      await db.insert(schema.passengers).values({
        tripId: t.id, seatNo: i + 1, nameEnc: encrypt(name), phoneEnc: hasPhone ? encrypt(ph) : null, phoneHash: hasPhone ? hmac(ph, "phone") : null,
        nokNameEnc: encrypt(`${FIRST[(seq * 3 + 1) % FIRST.length]} ${LAST[(seq * 5) % LAST.length]}`), nokPhoneEnc: encrypt(nok), nokRelationship: REL[seq % REL.length],
        verificationLevel: hasPhone ? (seq % 3 === 0 ? 1 : 2) : 1, ageBand: seq % 11 === 0 && i > 0 ? "child" : "adult", guardianSeat: seq % 11 === 0 && i > 0 ? i : null,
        boardingStatus: o.status === "departed" ? "boarded" : i < o.pax - 2 ? "boarded" : "booked", source: "staff",
      });
    }
    return t;
  };

  await trip({ tenant: sunrise, v: 0, route: "le", driver: "driver.emeka", park: jibowu.id, code: "SC-7KQ2M", status: "departed", progress: 0.46, minAgo: 280, pax: 12 });
  const ak = await trip({ tenant: sunrise, v: 1, route: "ak", driver: "driver.yusuf", park: utako.id, code: "SC-A2K9P", status: "departed", progress: 0.52, minAgo: 105, pax: 13 });
  await trip({ tenant: sunrise, v: 2, route: "li", driver: "driver.bayo", park: jibowu.id, code: "SC-LB4DX", status: "departed", progress: 0.71, minAgo: 95, offset: 0.025, pax: 40 });
  await trip({ tenant: sunrise, v: 3, route: "le", driver: "driver.emeka", park: jibowu.id, code: "SC-BRD3N", status: "boarding", pax: 9 });
  const el = await trip({ tenant: eastline, v: 4, route: "el", driver: "driver.kelechi", park: enuguPark.id, code: "SC-EN5TR", status: "departed", progress: 0.38, minAgo: 230, staleMin: 22, pax: 16 });
  await trip({ tenant: eastline, v: 5, route: "ea", driver: "driver.sani", park: enuguPark.id, code: "SC-MK8UV", status: "departed", progress: 0.3, minAgo: 160, pax: 11 });

  // Open, unacknowledged panic on the Abuja–Kaduna corridor (Sunrise operator room owns it).
  const panic = await raiseIncident({ tripId: ak.id, vehicleId: ak.vehicleId, tenantId: sunrise.id, trigger: "panic", lat: ak.lastLat, lon: ak.lastLon, data: { source: "driver_app" } });
  await db.update(schema.incidents).set({ ackDeadline: new Date(now + 75_000) }).where(eq(schema.incidents.id, panic.incident.id));
  // Signal lost in a risk corridor on an Eastline trip, already acknowledged by central (Eastline has no control room of its own).
  const sig = await raiseIncident({ tripId: el.id, vehicleId: el.vehicleId, tenantId: eastline.id, trigger: "signal_loss", lat: el.lastLat, lon: el.lastLon, data: { corridor: "Benin–Ore expressway", silentMin: 22 } });
  const [central] = await db.select().from(schema.users).where(eq(schema.users.username, "central.desk"));
  await acknowledge(sig.incident.id, central.id);
  await appendEvent(sig.incident.id, "note", central.id, "Called driver twice, no answer. Calling Eastline duty manager.");
  await seedDemoGeofences();
  console.log("[demo] seeded. Account password = DEMO_PASSWORD (not printed)." + (printedPins ? ` Driver PINs (shown once; set DEMO_CANCEL_PIN and DEMO_DURESS_PIN to choose them): cancel ${cancelPin}, duress ${duressPin}.` : " Driver PINs taken from DEMO_CANCEL_PIN and DEMO_DURESS_PIN."));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seedDemo();
  await sql.end();
}
