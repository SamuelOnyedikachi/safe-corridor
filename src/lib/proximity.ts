import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { routePaths } from "@/lib/routePaths";
import { db, schema } from "@/db";
import { getSettings, type PlatformSettings } from "./settings";
import { distanceToPath, haversineM, type LngLat } from "./geo";
import { hasPostgis } from "./geoDb";
import { allowShared } from "./rateLimit";
import { nearestTown } from "./towns";
import type { Trigger } from "./rules";

/** Incidents that warn nearby drivers. A staff-confirmed incident of any kind also qualifies. */
export const MAJOR_TRIGGERS: Trigger[] = ["panic", "duress", "passenger_panic", "security", "crash", "accident"];
export const isMajor = (i: { trigger: string; status: string }) => MAJOR_TRIGGERS.includes(i.trigger as Trigger) || i.status === "confirmed";

/** Per driver: at most this many proximity alerts per 10 minutes (more are recorded as suppressed). */
export const DRIVER_ALERTS_PER_10_MIN = 3;
/** The same incident is re-scanned at most once a minute (new vehicles entering the zone). */
export const RESCAN_MS = 60_000;
/** Unacknowledged alerts get an SMS after this long. */
export const SMS_FALLBACK_MS = 120_000;

export interface Candidate { tripId: string; vehicleId: string; driverUserId: string | null; tenantId: string; lon: number; lat: number; path: LngLat[]; bufferM: number }
export interface Nearby { tripId: string; vehicleId: string; driverUserId: string | null; tenantId: string; reason: "radius" | "ahead"; distanceM: number }

/**
 * Pure selection (unit-tested): trips within the radius, plus trips further back on a corridor that passes the incident,
 * heading towards it within aheadKm. Excludes the incident's own vehicle.
 */
export function selectNearby(point: LngLat, cands: Candidate[], s: Pick<PlatformSettings, "proximityRadiusKm" | "proximityAheadKm">, excludeVehicleId?: string): Nearby[] {
  const out: Nearby[] = [];
  for (const c of cands) {
    if (c.vehicleId === excludeVehicleId) continue;
    const d = haversineM(point, [c.lon, c.lat]);
    if (d <= s.proximityRadiusKm * 1000) { out.push({ ...pick(c), reason: "radius", distanceM: Math.round(d) }); continue; }
    if (s.proximityAheadKm <= 0 || c.path.length < 2) continue;
    const inc = distanceToPath(point, c.path);
    if (inc.distanceM > Math.max(c.bufferM, 2000)) continue; // the incident is not on this vehicle's corridor
    const me = distanceToPath([c.lon, c.lat], c.path);
    if (me.distanceM > Math.max(c.bufferM, 2000) * 2) continue; // vehicle is off its corridor; radius rule only
    const ahead = inc.along - me.along;
    if (ahead > 0 && ahead <= s.proximityAheadKm * 1000) out.push({ ...pick(c), reason: "ahead", distanceM: Math.round(ahead) });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM);
}
const pick = (c: Candidate) => ({ tripId: c.tripId, vehicleId: c.vehicleId, driverUserId: c.driverUserId, tenantId: c.tenantId });

/** Live trips that could be affected. Uses PostGIS (ST_DWithin on trips.last_geog) when present, else loads live trips and filters in TypeScript. */
export async function candidatesNear(point: LngLat, maxKm: number): Promise<Candidate[]> {
  const base = and(inArray(schema.trips.status, ["boarding", "departed"]), sql`${schema.trips.lastLat} is not null`, sql`${schema.trips.lastLon} is not null`);
  const where = (await hasPostgis())
    ? and(base, sql`ST_DWithin(${sql.raw('"trips"."last_geog"')}, ST_SetSRID(ST_MakePoint(${point[0]}, ${point[1]}), 4326)::geography, ${maxKm * 1000})`)
    : base;
  const rows = await db.select({ t: schema.trips, bufferM: schema.routes.bufferM }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(where);
  const paths = await routePaths(rows.map((r) => r.t.routeId));
  return rows
    .map(({ t, bufferM }) => ({ tripId: t.id, vehicleId: t.vehicleId, driverUserId: t.driverUserId, tenantId: t.tenantId, lon: t.lastLon!, lat: t.lastLat!, path: paths.get(t.routeId) ?? [], bufferM }))
    .filter((c) => haversineM(point, [c.lon, c.lat]) <= maxKm * 1000 + 1);
}

const CATEGORY: Partial<Record<Trigger, string>> = { panic: "security alert", duress: "security alert", passenger_panic: "security alert", security: "security alert", crash: "crash", accident: "crash" };

export function alertText(trigger: string, n: Nearby, near: string | null) {
  const km = (n.distanceM / 1000).toFixed(1);
  const what = CATEGORY[trigger as Trigger] ?? "serious incident";
  const where = n.reason === "ahead" ? `${km} km ahead on your route` : `${km} km from you`;
  return `Safe Corridor ALERT: ${what} reported ${where}${near ? ` near ${near}` : ""}. Stay alert, keep doors locked, do not stop for strangers, and follow control room advice. Tap Acknowledge.`;
}

/**
 * Warns drivers near a major incident. Deduplicated per (incident, trip); rate-limited per incident and per driver.
 * The public map is never touched: alerts go only to the drivers, the incident page and the control room.
 */
export async function runProximity(incidentId: string, opts: { force?: boolean } = {}) {
  const s = await getSettings();
  if (!s.proximityEnabled) return { scanned: false, sent: 0, suppressed: 0 };
  const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
  if (!i || i.lat == null || i.lon == null || !["open", "acknowledged", "confirmed"].includes(i.status) || !isMajor(i)) return { scanned: false, sent: 0, suppressed: 0 };
  if (!opts.force && !(await allowShared(`prox-inc:${incidentId}`, 1, RESCAN_MS))) return { scanned: false, sent: 0, suppressed: 0 };
  const point: LngLat = [i.lon, i.lat];
  const cands = await candidatesNear(point, Math.max(s.proximityRadiusKm, s.proximityAheadKm));
  const nearby = selectNearby(point, cands, s, i.vehicleId);
  const near = nearestTown(point)?.name ?? null;
  let sent = 0, suppressed = 0;
  for (const n of nearby) {
    const [row] = await db.insert(schema.proximityAlerts).values({ incidentId, tripId: n.tripId, vehicleId: n.vehicleId, driverUserId: n.driverUserId, reason: n.reason, distanceM: n.distanceM })
      .onConflictDoNothing().returning();
    if (!row) continue; // already warned for this incident
    if (!n.driverUserId || !(await allowShared(`prox-drv:${n.driverUserId}`, DRIVER_ALERTS_PER_10_MIN, 10 * 60_000))) {
      await db.update(schema.proximityAlerts).set({ status: n.driverUserId ? "suppressed" : "no_driver" }).where(eq(schema.proximityAlerts.id, row.id));
      suppressed++; continue;
    }
    const [m] = await db.insert(schema.messages).values({
      threadId: row.id, tenantId: n.tenantId, tripId: n.tripId, incidentId, fromUserId: null, toUserId: n.driverUserId,
      scope: "proximity", body: alertText(i.trigger, n, near), ackRequired: true,
    }).returning({ id: schema.messages.id });
    await db.update(schema.proximityAlerts).set({ messageId: m.id }).where(eq(schema.proximityAlerts.id, row.id));
    sent++;
  }
  if (sent || suppressed) {
    const { appendEvent } = await import("./incidents");
    await appendEvent(incidentId, "proximity_alert", null, `${sent} nearby driver${sent === 1 ? "" : "s"} warned${suppressed ? `, ${suppressed} not messaged (rate limit or no driver)` : ""}`, { sent, suppressed, radiusKm: s.proximityRadiusKm, aheadKm: s.proximityAheadKm });
    const { publishLive } = await import("./bus");
    await publishLive("incident", { incidentId });
  }
  return { scanned: true, sent, suppressed };
}

/** Worker: re-scan active major incidents (new vehicles entering the zone) and send SMS for alerts nobody acknowledged. */
export async function runProximityTick(now = new Date()) {
  const s = await getSettings();
  let sent = 0;
  if (s.proximityEnabled) {
    const act = await db.select().from(schema.incidents).where(inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]));
    for (const i of act.filter(isMajor)) sent += (await runProximity(i.id).catch(() => ({ sent: 0 }))).sent;
  }
  const late = await db.select({ m: schema.messages, phone: schema.users.phone }).from(schema.messages)
    .innerJoin(schema.users, eq(schema.users.id, schema.messages.toUserId))
    .where(and(eq(schema.messages.ackRequired, true), isNull(schema.messages.ackedAt), isNull(schema.messages.smsAt), lt(schema.messages.createdAt, new Date(now.getTime() - SMS_FALLBACK_MS))));
  const { enqueue } = await import("./sms");
  for (const { m, phone } of late) {
    if (phone) await enqueue({ to: phone, purpose: m.scope === "zone" ? "zone_alert" : "proximity_alert", body: m.body.replace(" Tap Acknowledge.", " Reply or open the driver app to acknowledge."), incidentId: m.incidentId });
    await db.update(schema.messages).set({ smsAt: new Date() }).where(eq(schema.messages.id, m.id));
  }
  return { sent, sms: late.length };
}

/** Vehicles warned about an incident, for the incident page and control room (staff only). */
export async function proximityFor(incidentIds: string[]) {
  if (!incidentIds.length) return [];
  const rows = await db.select({ a: schema.proximityAlerts, plate: schema.vehicles.plate, code: schema.trips.code, lat: schema.trips.lastLat, lon: schema.trips.lastLon, operator: schema.tenants.name, ackedAt: schema.messages.ackedAt, smsAt: schema.messages.smsAt, driver: schema.users.displayName })
    .from(schema.proximityAlerts).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.proximityAlerts.vehicleId))
    .innerJoin(schema.trips, eq(schema.trips.id, schema.proximityAlerts.tripId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .leftJoin(schema.messages, eq(schema.messages.id, schema.proximityAlerts.messageId)).leftJoin(schema.users, eq(schema.users.id, schema.proximityAlerts.driverUserId))
    .where(inArray(schema.proximityAlerts.incidentId, incidentIds)).orderBy(schema.proximityAlerts.distanceM);
  return rows.map((r) => ({
    id: r.a.id, incidentId: r.a.incidentId, tripId: r.a.tripId, plate: r.plate, code: r.code, operator: r.operator, driver: r.driver, lat: r.lat, lon: r.lon,
    reason: r.a.reason, distanceM: r.a.distanceM, status: r.a.status, createdAt: r.a.createdAt.toISOString(), ackedAt: r.ackedAt?.toISOString() ?? null, smsAt: r.smsAt?.toISOString() ?? null,
  }));
}
