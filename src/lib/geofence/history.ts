/** Zone entry and exit history: one query shared by the zone page, the trip page, the vehicle drill-down and /drill/zone_events. */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { fitPage, type Paging } from "@/lib/paging";
import { zoneEventWhere } from "./access";
import { ZONE_KIND_LABEL, isZoneKind } from "./core";

export interface ZoneEventFilter { geofence?: string; vehicle?: string; trip?: string; event?: string; type?: string; operator?: string; from?: string; to?: string }
export interface ZoneEventRow {
  id: string; at: string; event: string; zoneType: string; zoneName: string; zoneKind: string | null; kindLabel: string; geofenceId: string | null;
  plate: string; vehicleId: string; tripId: string | null; tripCode: string | null; operator: string; tenantId: string; outcome: string; dwellMin: number | null; incidentId: string | null;
  lat: number | null; lon: number | null;
}
export const EVENT_LABEL: Record<string, string> = { enter: "Entered", exit: "Left", dwell: "Dwell", depart: "Left park" };
export const OUTCOME_LABEL: Record<string, string> = {
  alarm: "Alarm raised", notified: "Control room notified", logged: "Logged", outside_hours: "Outside active hours", warned: "Warning sent", acknowledged: "Warning acknowledged", unacknowledged: "Not acknowledged: alarm raised",
  suppressed: "Not sent (rate limit)", no_driver: "No driver to warn", departed: "Trip departed", not_released: "Left without release",
};
export const OUTCOME_TONE: Record<string, "ok" | "warn" | "bad" | "mute" | "info"> = {
  alarm: "bad", not_released: "bad", unacknowledged: "bad", acknowledged: "ok", notified: "info", warned: "warn", departed: "ok", logged: "mute", outside_hours: "mute", suppressed: "mute", no_driver: "mute",
};
export const TYPE_LABEL: Record<string, string> = { geofence: "Geofence", advisory: "Advisory", corridor: "Risk zone", park: "Origin park" };
export const kindLabelOf = (zoneType: string, kind: string | null) => (zoneType === "geofence" && isZoneKind(kind) ? ZONE_KIND_LABEL[kind] : TYPE_LABEL[zoneType] ?? "Zone");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function zoneEventConds(v: Viewer, f: ZoneEventFilter): SQL[] {
  const c: SQL[] = [zoneEventWhere(v, "e")];
  if (f.geofence && UUID.test(f.geofence)) c.push(sql`e.geofence_id = ${f.geofence}::uuid`);
  if (f.vehicle && UUID.test(f.vehicle)) c.push(sql`e.vehicle_id = ${f.vehicle}::uuid`);
  if (f.trip && UUID.test(f.trip)) c.push(sql`e.trip_id = ${f.trip}::uuid`);
  if (f.operator && UUID.test(f.operator)) c.push(sql`e.tenant_id = ${f.operator}::uuid`);
  if (f.event && ["enter", "exit", "dwell", "depart"].includes(f.event)) c.push(sql`e.event = ${f.event}`);
  if (f.type && ["geofence", "advisory", "corridor", "park"].includes(f.type)) c.push(sql`e.zone_type = ${f.type}`);
  if (f.from && YMD.test(f.from)) c.push(sql`e.at >= (${f.from}::date)::timestamp at time zone 'Africa/Lagos'`);
  if (f.to && YMD.test(f.to)) c.push(sql`e.at < ((${f.to}::date) + 1)::timestamp at time zone 'Africa/Lagos'`);
  return c;
}

export async function zoneEvents(v: Viewer, f: ZoneEventFilter, paging: Paging): Promise<{ rows: ZoneEventRow[]; total: number; page: number }> {
  const where = sql.join(zoneEventConds(v, f), sql` and `);
  const [{ n } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from zone_events e where ${where}`);
  const pg = fitPage(paging, Number(n));
  const rows = await db.execute<Record<string, unknown>>(sql`
    select e.id, e.at, e.event, e.zone_type, e.zone_name, e.zone_kind, e.geofence_id, e.vehicle_id, e.trip_id, e.tenant_id, e.outcome, e.dwell_min, e.incident_id, e.lat, e.lon,
      vh.plate, tr.code as trip_code, te.name as operator
    from zone_events e join vehicles vh on vh.id = e.vehicle_id join tenants te on te.id = e.tenant_id left join trips tr on tr.id = e.trip_id
    where ${where} order by e.at desc, e.created_at desc limit ${pg.size} offset ${pg.offset}`);
  return {
    total: Number(n), page: pg.page,
    rows: rows.map((r) => ({
      id: String(r.id), at: new Date(String(r.at)).toISOString(), event: String(r.event), zoneType: String(r.zone_type), zoneName: String(r.zone_name), zoneKind: r.zone_kind == null ? null : String(r.zone_kind),
      kindLabel: kindLabelOf(String(r.zone_type), r.zone_kind == null ? null : String(r.zone_kind)), geofenceId: r.geofence_id == null ? null : String(r.geofence_id),
      plate: String(r.plate), vehicleId: String(r.vehicle_id), tripId: r.trip_id == null ? null : String(r.trip_id), tripCode: r.trip_code == null ? null : String(r.trip_code),
      operator: String(r.operator), tenantId: String(r.tenant_id), outcome: String(r.outcome), dwellMin: r.dwell_min == null ? null : Number(r.dwell_min), incidentId: r.incident_id == null ? null : String(r.incident_id),
      lat: r.lat == null ? null : Number(r.lat), lon: r.lon == null ? null : Number(r.lon),
    })),
  };
}
