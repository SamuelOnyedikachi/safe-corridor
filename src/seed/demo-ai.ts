/**
 * Demo data for the AI features (all fictional, inside the sc-demo-* organisations). Called from seedDemoAccounts.
 * - Arrived history trips with positions on both demo routes, so route movement profiles and arrival predictions have data.
 * - The shuttle trip on the road is moving slowly (about 25 km/h) so an "unusual movement" advisory appears.
 * - Five night-time incidents near Auchi–Okene (outside the demo risk zones), so a hotspot suggestion appears.
 * - A vehicle typed as "RSH 517 XA" (duplicate of RSH-517-XA) and a double entry on the on-road trip, for /admin/duplicates.
 * - Cash fares on history trips with one unusually low day, for the Finance flags.
 * - One driver report waiting in the control room's report queue.
 * Idempotent: history is created once (seed_key hist-NNN, ordinary trip codes); the rest is upserted.
 */
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { encrypt, hmac } from "@/lib/crypto";
import { pointAlong, nearestOnPath, bearing, type LngLat } from "@/lib/geo";
import { TOWNS } from "@/lib/towns";
import { tripCode } from "@/lib/codes";
import { nokNameFor } from "./nok-names";

const FARE_NAMES = ["Chiamaka Obi", "Sadiq Abubakar", "Tolu Adebayo", "Ebere Nwachukwu", "Danladi Yakubu", "Ronke Balogun", "Ikenna Ezeh", "Hauwa Bello", "Femi Oladipo", "Ngozi Uche", "Aliyu Sule"];

type Ctx = {
  tid: Record<string, string>; uid: Record<string, string>; routeA: string; routeB: string; v1: string; v2: string; v3: string;
  garrison: string; utako: string; trip2: { id: string }; trip3: { id: string }; path: LngLat[];
};

const town = (n: string) => TOWNS.find((t) => t.name === n)!.at as LngLat;
// Deterministic pseudo-random so re-seeding gives the same history.
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

export async function seedDemoAi(c: Ctx) {
  const now = Date.now();
  const have = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(like(schema.trips.seedKey, "hist-%"));
  // Re-run: the (fictional) fare passengers on history trips get the current names, replacing older "Demo Fare n" rows.
  if ((have[0]?.n ?? 0) > 0) {
    const histPax = await db.select({ id: schema.passengers.id, seatNo: schema.passengers.seatNo }).from(schema.passengers)
      .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).where(and(like(schema.trips.seedKey, "hist-%"), inArray(schema.trips.tenantId, [c.tid["sc-demo-lines"]!, c.tid["sc-demo-shuttle"]!])));
    for (const p of histPax) await db.update(schema.passengers).set({ nameEnc: encrypt(FARE_NAMES[((p.seatNo ?? 1) - 1) % FARE_NAMES.length]!), nokNameEnc: encrypt(nokNameFor(FARE_NAMES[((p.seatNo ?? 1) - 1) % FARE_NAMES.length]!)) }).where(eq(schema.passengers.id, p.id));
  }
  if ((have[0]?.n ?? 0) === 0) {
    const r = rng(42);
    const mk = async (k: number, tenant: string, routeId: string, vehicleId: string, driver: string, daysAgo: number, cashPax: number) => {
      const dep = new Date(now - daysAgo * 86_400_000 - 3 * 3_600_000);
      const minutes = 560 + Math.round(r() * 80);
      const arr = new Date(dep.getTime() + minutes * 60_000);
      const [t] = await db.insert(schema.trips).values({ tenantId: c.tid[tenant], routeId, vehicleId, driverUserId: c.uid[driver], parkId: c.garrison, destParkId: c.utako, fareKobo: 4_500_000,
        code: tripCode(), seedKey: `hist-${String(k).padStart(3, "0")}`, scheduledAt: dep, departedAt: dep, arrivedAt: arr, status: "arrived", arrivedBy: "geofence", manifestClosedAt: dep, missingCheckedAt: arr }).returning();
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const f = i / 40;
        const p = pointAlong(c.path, f), q = pointAlong(c.path, Math.min(1, f + 0.01));
        const stopped = f < 0.05 && i % 2 === 0; // loading at the park
        pts.push({ vehicleId, tripId: t.id, at: new Date(dep.getTime() + f * minutes * 60_000), lat: p[1], lon: p[0], speedKph: stopped ? 0 : Math.round(64 + r() * 14), heading: bearing(p, q), source: "phone" });
      }
      await db.insert(schema.positions).values(pts);
      for (let s = 1; s <= cashPax; s++) {
        await db.insert(schema.passengers).values({ tripId: t.id, seatNo: s, nameEnc: encrypt(FARE_NAMES[(s - 1) % FARE_NAMES.length]!), nokNameEnc: encrypt(nokNameFor(FARE_NAMES[(s - 1) % FARE_NAMES.length]!)), nokPhoneEnc: encrypt("2348030009999"),
          farePaidKobo: 4_500_000, paymentMethod: "cash", boardingStatus: "boarded", source: "staff" });
      }
      return t;
    };
    let k = 1;
    // Lines: one arrived trip a day for 21 days (cash fares 9–11 a day; yesterday only 2, which Finance flags).
    for (let d = 1; d <= 21; d++) await mk(k++, "sc-demo-lines", c.routeA, c.v2, "driver2", d, d === 1 ? 2 : 9 + (d % 3));
    // Shuttle: eight arrived trips over the last two weeks (no fares: Finance flags need a park history, Lines has it).
    for (let d = 1; d <= 8; d++) await mk(k++, "sc-demo-shuttle", c.routeB, c.v3, "driver3", d * 2 - 1, 0);

    // Night incidents near Auchi–Okene over the last two months (closed, not false alarms).
    const mid = nearestOnPath([(town("Auchi")[0] + town("Okene")[0]) / 2, (town("Auchi")[1] + town("Okene")[1]) / 2], c.path).progress;
    const hist = await db.select({ id: schema.trips.id, vehicleId: schema.trips.vehicleId, tenantId: schema.trips.tenantId }).from(schema.trips).where(like(schema.trips.seedKey, "hist-%")).orderBy(schema.trips.seedKey).limit(5);
    const triggers = ["security", "panic", "security", "long_stop", "security"] as const;
    for (let i = 0; i < hist.length; i++) {
      const at = pointAlong(c.path, mid + (i - 2) * 0.006);
      const when = new Date(now - (8 + i * 11) * 86_400_000);
      when.setUTCHours(20 + (i % 3), 15 * i, 0, 0); // 21:00–23:45 WAT
      await db.insert(schema.incidents).values({ tenantId: hist[i]!.tenantId, tripId: hist[i]!.id, vehicleId: hist[i]!.vehicleId, trigger: triggers[i]!, severity: triggers[i] === "long_stop" ? "medium" : "high",
        status: "closed", ackDeadline: new Date(when.getTime() + 120_000), ackAt: new Date(when.getTime() + 60_000), closedAt: new Date(when.getTime() + 3_600_000), outcome: "Resolved: patrol attended, road reopened",
        description: "Men flagging down vehicles at night near the Auchi–Okene stretch", lat: at[1], lon: at[0], createdAt: when });
    }
  }

  // The shuttle trip on the road is crawling (about 25 km/h in the last 15 minutes).
  const [t3] = await db.select().from(schema.trips).where(eq(schema.trips.id, c.trip3.id));
  if (t3?.lastLat != null && t3.lastLon != null) {
    await db.update(schema.trips).set({ lastSpeedKph: 25, lastFixAt: new Date() }).where(eq(schema.trips.id, t3.id));
    const recent = await db.select({ n: sql<number>`count(*)::int` }).from(schema.positions).where(and(eq(schema.positions.tripId, t3.id), sql`${schema.positions.at} > now() - interval '15 minutes'`, sql`${schema.positions.speedKph} < 30`));
    if ((recent[0]?.n ?? 0) < 4) {
      const prog = t3.progress ?? 0.6;
      await db.insert(schema.positions).values([0, 1, 2, 3, 4].map((i) => { const p = pointAlong(c.path, prog - (4 - i) * 0.0004); return { vehicleId: t3.vehicleId, tripId: t3.id, at: new Date(now - (12 - i * 3) * 60_000), lat: p[1], lon: p[0], speedKph: 22 + i, heading: t3.lastHeading, source: "phone" }; }));
    }
  }

  // Duplicates: the same bus typed with spaces, and a passenger entered twice on the on-road trip.
  await db.insert(schema.vehicles).values({ tenantId: c.tid["sc-demo-lines"], plate: "RSH 517 XA", model: "Toyota Hiace", seats: 14, kind: "bus", color: "White" }).onConflictDoNothing();
  const [seat7] = await db.select({ id: schema.passengers.id }).from(schema.passengers).where(and(eq(schema.passengers.tripId, c.trip2.id), eq(schema.passengers.seatNo, 7)));
  if (seat7) await db.update(schema.passengers).set({ nameEnc: encrypt("Ifeanyi Ugwu.") }).where(eq(schema.passengers.id, seat7.id));
  if (!seat7) {
    const phone = "2348030009202"; // same person as seat 2 (Ifeanyi Ugwu), typed slightly differently
    await db.insert(schema.passengers).values({ tripId: c.trip2.id, seatNo: 7, nameEnc: encrypt("Ifeanyi Ugwu."), phoneEnc: encrypt(phone), phoneHash: hmac(phone, "phone"), nokNameEnc: encrypt("Chinwe Ugwu"), nokPhoneEnc: encrypt("2348030009902"), nokRelationship: "sibling", ageBand: "adult", farePaidKobo: 4_500_000, paymentMethod: "cash" });
  }

  // One driver report waiting for the control room (triaged by keyword rules if AI is off when seeding).
  const [rep] = await db.select({ id: schema.fieldReports.id }).from(schema.fieldReports).where(and(eq(schema.fieldReports.tripId, c.trip2.id), eq(schema.fieldReports.source, "driver")));
  if (!rep) {
    const { createFieldReport } = await import("@/lib/ai/triage");
    await createFieldReport({ source: "driver", via: "text", text: "Wahala for road after Okene: some men dey block road with sticks, dem dey stop motors. I don slow down, passengers dey fear.", tripId: c.trip2.id, tenantId: c.tid["sc-demo-lines"], reporterUserId: c.uid.driver2, lang: "pcm" }, { kind: "system", key: "system" });
  }

  // Learn route profiles now (statistics only, no AI provider), so advisories and arrival predictions work straight away.
  const { learnRouteProfiles } = await import("@/lib/ai/movement");
  await learnRouteProfiles();
}
