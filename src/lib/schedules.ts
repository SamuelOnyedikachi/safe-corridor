import { and, eq, gt, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { tripCode } from "./codes";

/** Nigeria is UTC+1 all year (no daylight saving), so local dates and times can be computed with a fixed offset. */
const OFFSET_MS = 3_600_000;
export const lagosDate = (d: Date) => new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
/** ISO weekday of a YYYY-MM-DD date: 1 = Monday … 7 = Sunday. */
export const isoWeekday = (ymd: string) => ((new Date(ymd + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
export const lagosDateTime = (ymd: string, hhmm: string) => new Date(Date.parse(`${ymd}T${hhmm}:00Z`) - OFFSET_MS);
export const lagosDayStart = (d: Date) => lagosDateTime(lagosDate(d), "00:00");

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
export function normDays(input: string | string[]): string {
  const set = new Set((Array.isArray(input) ? input : input.split("")).map(Number).filter((n) => n >= 1 && n <= 7));
  return [...set].sort().join("");
}
export function describeDays(days: string) {
  if (days === "1234567") return "Every day";
  if (days === "12345") return "Mon–Fri";
  if (days === "123456") return "Mon–Sat";
  if (days === "67") return "Weekends";
  return days.split("").map((d) => DAY_NAMES[Number(d) - 1]).join(", ");
}

export interface ScheduleLike { days: string; validFrom: string; validTo: string | null; active: boolean; departTime: string }
export function runsOn(s: ScheduleLike, ymd: string) {
  return s.active && s.days.includes(String(isoWeekday(ymd))) && ymd >= s.validFrom && (!s.validTo || ymd <= s.validTo);
}

/**
 * Creates the trips for active schedules for today and the next `daysAhead` days (Lagos dates). Idempotent:
 * (schedule, service date) is unique, so running it every few minutes, or from two workers, never duplicates a trip.
 * Departures more than an hour in the past are not created (e.g. a schedule added at noon for 06:30 starts tomorrow).
 */
export async function generateScheduledTrips(now = new Date(), daysAhead = 1, onlyScheduleIds?: string[]) {
  const where = [eq(schema.schedules.active, true), eq(schema.tenants.status, "active"), eq(schema.routes.active, true), eq(schema.vehicles.active, true)];
  if (onlyScheduleIds) where.push(inArray(schema.schedules.id, onlyScheduleIds.length ? onlyScheduleIds : ["00000000-0000-0000-0000-000000000000"]));
  const rows = await db.select({ s: schema.schedules, tenant: schema.tenants, veh: schema.vehicles, route: schema.routes }).from(schema.schedules)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.schedules.tenantId))
    .innerJoin(schema.routes, eq(schema.routes.id, schema.schedules.routeId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.schedules.vehicleId))
    .where(and(...where));
  const today = lagosDate(now);
  const { departureBlock } = await import("./compliance");
  const drivers = await db.select({ d: schema.drivers, u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId));
  const driverBy = new Map(drivers.map((x) => [x.d.userId, x]));
  let created = 0;
  for (let d = 0; d <= daysAhead; d++) {
    const ymd = addDays(today, d);
    const values = rows.filter(({ s, tenant, veh }) => {
      if (!runsOn(s, ymd)) return false;
      const at = lagosDateTime(ymd, s.departTime);
      if (at.getTime() <= now.getTime() - 3_600_000) return false;
      if (veh.fleetStatus && veh.fleetStatus !== "active") return false;
      const drv = s.driverUserId ? driverBy.get(s.driverUserId) : null;
      const block = departureBlock(tenant.settings, veh, drv ? { name: drv.u.displayName, licenseExpires: drv.d.licenseExpires, ninVerified: drv.d.ninVerified } : null, ymd);
      return !block;
    }).map(({ s, route }) => {
      const at = lagosDateTime(ymd, s.departTime);
      return { tenantId: s.tenantId, routeId: s.routeId, vehicleId: s.vehicleId, driverUserId: s.driverUserId, parkId: s.parkId, destParkId: s.destParkId ?? route.destParkId, fareKobo: s.fareKobo ?? route.fareKobo, code: tripCode(), scheduledAt: at, scheduleId: s.id, serviceDate: ymd };
    });
    if (!values.length) continue;
    const r = await db.insert(schema.trips).values(values).onConflictDoNothing({ target: [schema.trips.scheduleId, schema.trips.serviceDate] }).returning({ id: schema.trips.id });
    created += r.length;
  }
  return created;
}

/**
 * When a schedule is changed or paused, its future trips that nobody has started (still "scheduled", no passengers booked)
 * are removed so they can be regenerated from the new timetable. Trips with passengers are left for the park to handle.
 */
export async function clearUnstartedTrips(scheduleId: string, now = new Date()) {
  const r = await db.delete(schema.trips).where(and(
    eq(schema.trips.scheduleId, scheduleId), eq(schema.trips.status, "scheduled"), gt(schema.trips.scheduledAt, now),
    sql`not exists (select 1 from passengers p where p.trip_id = ${schema.trips.id})`,
  )).returning({ id: schema.trips.id });
  return r.length;
}

/** Trips on the departures board: today's (Lagos) departures, plus anything still boarding or delayed from earlier. */
/** Departures board filter: a date range (YYYY-MM-DD, WAT) and a daily time window (HH:MM, WAT; may wrap past midnight). */
export type DepartureRange = { fromDate?: string; toDate?: string; fromTime?: string; toTime?: string };
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/, HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Validates the range from URL params: bad values are dropped, dates are ordered and capped at 31 days. */
export function cleanDepartureRange(raw: Record<string, string | undefined>): DepartureRange {
  const ok = (x: string | undefined, re: RegExp) => (x && re.test(x) && (re !== YMD_RE || !Number.isNaN(Date.parse(x))) ? x : undefined);
  let fromDate = ok(raw.date_from, YMD_RE), toDate = ok(raw.date_to, YMD_RE);
  if (fromDate && toDate && fromDate > toDate) [fromDate, toDate] = [toDate, fromDate];
  if (fromDate && toDate && Date.parse(toDate) - Date.parse(fromDate) > 30 * 86_400_000) toDate = new Date(Date.parse(fromDate) + 30 * 86_400_000).toISOString().slice(0, 10);
  return { fromDate, toDate, fromTime: ok(raw.time_from, HM_RE), toTime: ok(raw.time_to, HM_RE) };
}
const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

export async function departuresFor(tenantIds: string[] | null, now = new Date(), parkId?: string, range: DepartureRange = {}) {
  const start = lagosDayStart(now), end = new Date(start.getTime() + 86_400_000);
  const scope = tenantIds === null ? undefined : inArray(schema.trips.tenantId, tenantIds.length ? tenantIds : ["00000000-0000-0000-0000-000000000000"]);
  const dated = !!(range.fromDate || range.toDate);
  const rFrom = range.fromDate ? lagosDateTime(range.fromDate, "00:00") : null;
  const rTo = range.toDate ? lagosDateTime(range.toDate, "00:00") : rFrom;
  const dateWhen = dated ? and(rFrom ? gte(schema.trips.scheduledAt, rFrom) : undefined, rTo ? lt(schema.trips.scheduledAt, new Date(rTo.getTime() + 86_400_000)) : undefined) : undefined;
  // Time of day in WAT; a window like 22:00–05:00 wraps past midnight.
  const tod = sql`(extract(hour from ${schema.trips.scheduledAt} at time zone 'Africa/Lagos') * 60 + extract(minute from ${schema.trips.scheduledAt} at time zone 'Africa/Lagos'))`;
  const tf = range.fromTime ? minutesOf(range.fromTime) : null, tt = range.toTime ? minutesOf(range.toTime) : null;
  const timeWhen = tf != null && tt != null ? (tf <= tt ? sql`${tod} between ${tf} and ${tt}` : sql`(${tod} >= ${tf} or ${tod} <= ${tt})`) : tf != null ? sql`${tod} >= ${tf}` : tt != null ? sql`${tod} <= ${tt}` : undefined;
  const when = dated ? dateWhen : or(and(gte(schema.trips.scheduledAt, start), lt(schema.trips.scheduledAt, end)), inArray(schema.trips.status, ["boarding"]), and(eq(schema.trips.status, "scheduled"), gte(schema.trips.scheduledAt, new Date(start.getTime() - 86_400_000)), lt(schema.trips.scheduledAt, end)));
  const rows = await db.select({
    t: schema.trips, route: schema.routes.name, origin: schema.routes.origin, destination: schema.routes.destination, plate: schema.vehicles.plate, seats: schema.vehicles.seats,
    operator: schema.tenants.name, park: schema.parks.name, driver: schema.users.displayName,
    pax: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id} and p.boarding_status <> 'no_show')`,
  }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).leftJoin(schema.parks, eq(schema.parks.id, schema.trips.parkId))
    .leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId))
    .where(and(when, timeWhen, scope, parkId ? eq(schema.trips.parkId, parkId) : undefined)).orderBy(sql`coalesce(${schema.trips.delayedUntil}, ${schema.trips.scheduledAt})`).limit(500);
  return rows;
}

export const DELAY_REASONS = ["Vehicle not ready", "Waiting for passengers", "Driver delayed", "Road conditions", "Weather", "Security advisory", "Other"];
