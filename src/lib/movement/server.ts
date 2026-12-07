/**
 * Everyday movement, server side: consent (NDPA record), point intake, background ride detection and the
 * unconfirmed driver/vehicle match. Nothing here asserts who was in which vehicle; a match stays "unconfirmed"
 * until the rider says yes, and the rider can dismiss it, change the mode, hide a ride or delete everything.
 */
import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { hmac } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { nearestTown } from "@/lib/towns";
import { nearestLandmarksTo } from "@/lib/landmarkSearch";
import { haversineM, type LngLat } from "@/lib/geo";
import { clean, coTravel, detectSegments, isSameVehicle, type CleanPoint, type RawPoint, type TrackPoint } from "./detect";

export const CONSENT_VERSION = "movement-2026-12";
export const LOST_WINDOW_MS = 72 * 3_600_000;
const LOOKBACK_MS = 6 * 3_600_000;

export type Consent = { location: boolean; motion: boolean; wifi: boolean; nearby: boolean; consentedAt: Date | null };

export async function getConsent(userId: string): Promise<Consent> {
  const [c] = await db.select().from(schema.movementConsents).where(eq(schema.movementConsents.userId, userId));
  return { location: !!c?.location, motion: !!c?.motion, wifi: !!c?.wifi, nearby: !!c?.nearby, consentedAt: c?.consentedAt ?? null };
}

/** Saves the switches and logs one consent event per signal that changed. Wi-Fi and nearby phones (app only) need location. */
export async function setConsent(userId: string, next: { location: boolean; motion: boolean; wifi?: boolean; nearby?: boolean }, ip: string | null): Promise<Consent> {
  const before = await getConsent(userId);
  const motion = next.location && next.motion; // motion only helps alongside location
  const wifi = next.location && (next.wifi ?? before.wifi);
  const nearby = next.location && (next.nearby ?? before.nearby);
  const now = new Date();
  const on = next.location || motion;
  const vals = { location: next.location, motion, wifi, nearby, version: CONSENT_VERSION };
  await db.insert(schema.movementConsents).values({ userId, ...vals, consentedAt: on ? now : null, withdrawnAt: on ? null : now, updatedAt: now })
    .onConflictDoUpdate({ target: schema.movementConsents.userId, set: { ...vals, consentedAt: on ? (before.consentedAt ?? now) : before.consentedAt, withdrawnAt: on ? null : now, updatedAt: now } });
  const ipHash = ip ? hmac(ip, "consent-ip").slice(0, 32) : null;
  const events = ([["location", next.location, before.location], ["motion", motion, before.motion], ["wifi", wifi, before.wifi], ["nearby", nearby, before.nearby]] as const)
    .filter(([, n, b]) => n !== b).map(([signal, granted]) => ({ userId, signal, granted, version: CONSENT_VERSION, ipHash }));
  if (events.length) await db.insert(schema.consentEvents).values(events);
  if (events.length) await audit(userId, on ? "movement_consent" : "movement_withdraw", "user", userId, events.map((e) => `${e.signal}:${e.granted ? "on" : "off"}`).join(","), ip);
  if (!wifi && before.wifi) await db.delete(schema.wifiScans).where(eq(schema.wifiScans.userId, userId));
  if (!nearby && before.nearby) await db.delete(schema.bleSightings).where(eq(schema.bleSightings.userId, userId));
  return { location: next.location, motion, wifi, nearby, consentedAt: on ? (before.consentedAt ?? now) : before.consentedAt };
}

/** Deletes every movement record of mine (points, rides). Lost-item threads stay for the driver and operator until retention. */
export async function deleteMyMovement(userId: string, ip: string | null) {
  await db.delete(schema.movementPoints).where(eq(schema.movementPoints.userId, userId));
  await db.delete(schema.movementSegments).where(eq(schema.movementSegments.userId, userId));
  await db.delete(schema.wifiScans).where(eq(schema.wifiScans.userId, userId));
  await db.delete(schema.bleSightings).where(eq(schema.bleSightings.userId, userId));
  await db.delete(schema.activityEvents).where(eq(schema.activityEvents.userId, userId));
  await audit(userId, "movement_delete", "user", userId, null, ip);
}

export type PointIn = { at: number; lat: number; lon: number; acc?: number | null; speed?: number | null; heading?: number | null; motion?: number | null };

/** Stores a batch (consent checked) and updates rides. Returns how many points were kept. */
export async function ingestPoints(userId: string, pts: PointIn[], source: string): Promise<{ accepted: number }> {
  const c = await getConsent(userId);
  if (!c.location) return { accepted: 0 };
  const now = Date.now();
  const rows = pts.filter((p) => p.at <= now + 60_000 && p.at >= now - 24 * 3_600_000).slice(0, 500).map((p) => ({
    userId, at: new Date(p.at), lat: p.lat, lon: p.lon, accuracyM: p.acc ?? null, speedKph: p.speed ?? null,
    heading: p.heading ?? null, motion: c.motion ? p.motion ?? null : null, source,
  }));
  if (!rows.length) return { accepted: 0 };
  await db.insert(schema.movementPoints).values(rows);
  await processRides(userId).catch((e) => console.error("[movement] detect", e));
  await import("@/lib/tripJoins").then((m) => m.verifyJoins(userId)).catch((e) => console.error("[movement] joins", e));
  return { accepted: rows.length };
}

async function placeName(p: LngLat): Promise<string> {
  try {
    const [l] = await nearestLandmarksTo(p, { limit: 1, maxKm: 2 });
    if (l) return l.name;
  } catch { /* landmarks optional */ }
  const t = nearestTown(p);
  return t.distanceKm <= 8 ? t.name : `${t.distanceKm} km from ${t.name}`;
}

async function isDriver(userId: string) {
  const [m] = await db.select({ id: schema.memberships.id }).from(schema.memberships).where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.role, "driver"))).limit(1);
  return !!m;
}

type Candidate = { driverUserId: string; vehicleId: string | null; tripId: string | null; track: TrackPoint[] };

/** Signed-up drivers near the ride at the same time: their own movement points and their trips' vehicle positions. */
async function candidateDrivers(userId: string, from: number, to: number, path: LngLat[]): Promise<Candidate[]> {
  const lons = path.map((p) => p[0]), lats = path.map((p) => p[1]);
  const pad = 0.01, a = new Date(from - 30_000).toISOString(), b = new Date(to + 30_000).toISOString();
  const [minLon, maxLon, minLat, maxLat] = [Math.min(...lons) - pad, Math.max(...lons) + pad, Math.min(...lats) - pad, Math.max(...lats) + pad];
  const mp = await db.execute<{ uid: string; t: Date; lat: number; lon: number; kph: number | null; heading: number | null }>(sql`
    select mp.user_id::text as uid, mp.at as t, mp.lat, mp.lon, mp.speed_kph as kph, mp.heading
    from movement_points mp where mp.user_id <> ${userId}
      and exists (select 1 from memberships m where m.user_id = mp.user_id and m.role = 'driver')
      and mp.at between ${a}::timestamptz and ${b}::timestamptz and mp.lon between ${minLon} and ${maxLon} and mp.lat between ${minLat} and ${maxLat}
    order by mp.at limit 20000`);
  const pos = await db.execute<{ uid: string; vid: string; tid: string; t: Date; lat: number; lon: number; kph: number | null; heading: number | null }>(sql`
    select t.driver_user_id::text as uid, p.vehicle_id::text as vid, t.id::text as tid, p.at as t, p.lat, p.lon, p.speed_kph as kph, p.heading
    from positions p join trips t on t.id = p.trip_id
    where t.driver_user_id is not null and t.driver_user_id <> ${userId}
      and p.at between ${a}::timestamptz and ${b}::timestamptz and p.lon between ${minLon} and ${maxLon} and p.lat between ${minLat} and ${maxLat}
    order by p.at limit 20000`);
  const by = new Map<string, Candidate>();
  const get = (uid: string) => { let c = by.get(uid); if (!c) { c = { driverUserId: uid, vehicleId: null, tripId: null, track: [] }; by.set(uid, c); } return c; };
  for (const r of pos) { const c = get(r.uid); c.vehicleId = r.vid; c.tripId = r.tid; c.track.push({ t: new Date(r.t).getTime(), at: [Number(r.lon), Number(r.lat)], kph: r.kph == null ? null : Number(r.kph), heading: r.heading == null ? null : Number(r.heading) }); }
  for (const r of mp) get(r.uid).track.push({ t: new Date(r.t).getTime(), at: [Number(r.lon), Number(r.lat)], kph: r.kph == null ? null : Number(r.kph), heading: r.heading == null ? null : Number(r.heading) });
  // A driver seen only on their own phone: take the vehicle from their latest trip (last 30 days).
  for (const c of by.values()) {
    if (c.vehicleId) continue;
    const [t] = await db.select({ v: schema.trips.vehicleId }).from(schema.trips)
      .where(and(eq(schema.trips.driverUserId, c.driverUserId), gte(schema.trips.scheduledAt, new Date(Date.now() - 30 * 86_400_000)))).orderBy(desc(schema.trips.scheduledAt)).limit(1);
    c.vehicleId = t?.v ?? null;
  }
  return [...by.values()];
}

async function ownTripInWindow(userId: string, from: number, to: number) {
  const [t] = await db.select({ id: schema.trips.id }).from(schema.trips)
    .where(and(eq(schema.trips.driverUserId, userId), lte(schema.trips.scheduledAt, new Date(to)), sql`coalesce(${schema.trips.arrivedAt}, now()) >= ${new Date(from).toISOString()}::timestamptz`)).limit(1);
  return t?.id ?? null;
}

/** Re-detects rides over the last few hours and saves them (no prompt; the rider can correct later in My rides). */
export async function processRides(userId: string, now = Date.now()) {
  const since = new Date(now - LOOKBACK_MS);
  const raw = await db.select().from(schema.movementPoints).where(and(eq(schema.movementPoints.userId, userId), gte(schema.movementPoints.at, since))).orderBy(schema.movementPoints.at);
  const pts = clean(raw.map<RawPoint>((r) => ({ t: r.at.getTime(), lat: r.lat, lon: r.lon, acc: r.accuracyM, speedKph: r.speedKph, heading: r.heading })));
  const segs = detectSegments(pts, now);
  if (!segs.length) return [];
  const existing = await db.select().from(schema.movementSegments).where(and(eq(schema.movementSegments.userId, userId), gte(schema.movementSegments.endedAt, new Date(since.getTime() - 3_600_000))));
  const amDriver = await isDriver(userId);
  const out: string[] = [];
  for (const s of segs) {
    const overlap = existing.find((e) => e.startedAt.getTime() <= s.endedAt + 60_000 && e.endedAt.getTime() >= s.startedAt - 60_000);
    if (overlap && !overlap.open && overlap.endedAt.getTime() >= s.endedAt) { out.push(overlap.id); continue; } // already final
    const startAt = s.path[0], endAt = s.path[s.path.length - 1];
    const slice: CleanPoint[] = pts.slice(s.startIdx, s.endIdx + 1);
    const base = {
      startedAt: new Date(s.startedAt), endedAt: new Date(s.endedAt), open: s.open, distanceM: s.distanceM, avgKph: s.avgKph, maxKph: s.maxKph,
      stops: s.stops, startLat: startAt[1], startLon: startAt[0], endLat: endAt[1], endLon: endAt[0], path: s.path, updatedAt: new Date(),
    };
    const startPlace = overlap?.startPlace && haversineM([overlap.startLon, overlap.startLat], startAt) < 300 ? overlap.startPlace : await placeName(startAt);
    const endPlace = s.open ? null : overlap?.endPlace && haversineM([overlap.endLon, overlap.endLat], endAt) < 300 ? overlap.endPlace : await placeName(endAt);
    // Match only while nobody has decided; a confirmed or dismissed match is the rider's answer and stays.
    let match: Partial<typeof schema.movementSegments.$inferInsert> = {};
    if (!overlap?.decidedAt) {
      const cands = await candidateDrivers(userId, s.startedAt, s.endedAt, s.path);
      let best: { c: Candidate; r: ReturnType<typeof coTravel> } | null = null;
      for (const c of cands) { const r = coTravel(slice, c.track); if (isSameVehicle(r) && (!best || r.matchedM > best.r.matchedM)) best = { c, r }; }
      if (best) match = { driverUserId: best.c.driverUserId, vehicleId: best.c.vehicleId, tripId: best.c.tripId, matchStatus: "unconfirmed", matchM: best.r.matchedM, matchEvidence: { fraction: best.r.fraction, samples: best.r.samples, medianGapM: best.r.medianGapM, at: new Date().toISOString() } };
      else if (overlap?.matchStatus === "unconfirmed") match = {}; // keep an earlier suggestion; it may have been made on more data
    }
    let mode = overlap?.modeSource === "user" ? overlap.mode : "ride";
    if (overlap?.modeSource !== "user") {
      if (match.driverUserId || overlap?.driverUserId) mode = "passenger";
      else if (amDriver && await ownTripInWindow(userId, s.startedAt, s.endedAt)) mode = "driving";
    }
    if (overlap) {
      await db.update(schema.movementSegments).set({ ...base, startPlace, endPlace, mode, ...match }).where(eq(schema.movementSegments.id, overlap.id));
      out.push(overlap.id);
    } else {
      const [row] = await db.insert(schema.movementSegments).values({ userId, ...base, startPlace, endPlace, mode, modeSource: "auto", ...match }).returning({ id: schema.movementSegments.id });
      out.push(row.id);
    }
  }
  return out;
}

/* ---------------- My rides ---------------- */

export const firstName = (name: string | null | undefined) => (String(name ?? "").trim().split(/\s+/)[0] || "Driver");

export type RideView = {
  id: string; startedAt: string; endedAt: string; open: boolean; distanceM: number; stops: number; avgKph: number | null;
  from: string; to: string | null; path: LngLat[]; mode: string; modeSource: string;
  match: null | { status: string; driverFirst: string; plate: string | null; vehicle: string | null; operator: string | null; matchedKm: number };
  lost: null | { id: string; status: string };
  canReport: boolean;
};

export async function listRides(userId: string, limit = 60): Promise<RideView[]> {
  const rows = await db.select({ s: schema.movementSegments, dName: schema.users.displayName, plate: schema.vehicles.plate, model: schema.vehicles.model, kind: schema.vehicles.kind, color: schema.vehicles.color, op: schema.tenants.name })
    .from(schema.movementSegments)
    .leftJoin(schema.users, eq(schema.users.id, schema.movementSegments.driverUserId))
    .leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.movementSegments.vehicleId))
    .leftJoin(schema.tenants, eq(schema.tenants.id, schema.vehicles.tenantId))
    .where(and(eq(schema.movementSegments.userId, userId), isNull(schema.movementSegments.hiddenAt)))
    .orderBy(desc(schema.movementSegments.startedAt)).limit(limit);
  const ids = rows.map((r) => r.s.id);
  const lost = ids.length ? await db.select({ id: schema.lostItemReports.id, seg: schema.lostItemReports.segmentId, status: schema.lostItemReports.status }).from(schema.lostItemReports)
    .where(and(eq(schema.lostItemReports.reporterUserId, userId), inArray(schema.lostItemReports.segmentId, ids))) : [];
  const now = Date.now();
  return rows.map(({ s, dName, plate, model, kind, color, op }) => {
    const l = lost.find((x) => x.seg === s.id);
    const hasMatch = !!s.driverUserId && s.matchStatus !== "dismissed" && s.matchStatus != null;
    return {
      id: s.id, startedAt: s.startedAt.toISOString(), endedAt: s.endedAt.toISOString(), open: s.open, distanceM: s.distanceM, stops: s.stops, avgKph: s.avgKph,
      from: s.startPlace ?? "Start", to: s.open ? null : s.endPlace ?? "End", path: (s.path ?? []) as LngLat[], mode: s.mode, modeSource: s.modeSource,
      match: hasMatch ? { status: s.matchStatus!, driverFirst: firstName(dName), plate: plate ?? null, vehicle: [color, model ?? (kind && kind !== "bus" ? kind : null)].filter(Boolean).join(" ") || null, operator: op === "Private travellers" ? null : op ?? null, matchedKm: Math.round((s.matchM ?? 0) / 100) / 10 } : null,
      lost: l ? { id: l.id, status: l.status } : null,
      canReport: hasMatch && !l && now - s.endedAt.getTime() <= LOST_WINDOW_MS,
    };
  });
}

async function mine(userId: string, id: string) {
  const [s] = await db.select().from(schema.movementSegments).where(and(eq(schema.movementSegments.id, id), eq(schema.movementSegments.userId, userId)));
  return s ?? null;
}

export async function decideMatch(userId: string, id: string, yes: boolean) {
  const s = await mine(userId, id);
  if (!s || !s.driverUserId) return { error: "Ride not found." };
  await db.update(schema.movementSegments).set({ matchStatus: yes ? "confirmed" : "dismissed", decidedAt: new Date(), mode: yes ? "passenger" : s.modeSource === "user" ? s.mode : "ride", updatedAt: new Date() }).where(eq(schema.movementSegments.id, id));
  return { ok: true as const };
}

export async function setRideMode(userId: string, id: string, mode: "driving" | "passenger" | "ride") {
  const s = await mine(userId, id);
  if (!s) return { error: "Ride not found." };
  await db.update(schema.movementSegments).set({ mode, modeSource: "user", updatedAt: new Date(), ...(mode === "driving" && s.matchStatus === "unconfirmed" ? { matchStatus: "dismissed", decidedAt: new Date() } : {}) }).where(eq(schema.movementSegments.id, id));
  return { ok: true as const };
}

export async function hideRide(userId: string, id: string) {
  const s = await mine(userId, id);
  if (!s) return { error: "Ride not found." };
  await db.update(schema.movementSegments).set({ hiddenAt: new Date() }).where(eq(schema.movementSegments.id, id));
  return { ok: true as const };
}

/** Used by tests and the account menu badge: rides in the last 72 h with an undecided match. */
export async function pendingMatches(userId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.movementSegments)
    .where(and(eq(schema.movementSegments.userId, userId), eq(schema.movementSegments.matchStatus, "unconfirmed"), gte(schema.movementSegments.endedAt, new Date(Date.now() - LOST_WINDOW_MS)), isNull(schema.movementSegments.hiddenAt), ne(schema.movementSegments.open, true)));
  return n;
}
