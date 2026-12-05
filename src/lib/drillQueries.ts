import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "./auth";
import { OPERATOR_ROLES, canManageParks, isCentral, tenantIdsWith, agencyIds, canSeeDashboard, canSeeDirectory } from "./permissions";
import { reportScope } from "./reports";
import { complianceReport } from "./compliance";
import { addDays, lagosDate, lagosDateTime } from "./schedules";
import { nearestTown } from "./towns";
import { TRIGGER_LABEL } from "./incidentMeta";
import { ZONE_LABEL, type Zone } from "./zones";
import { formatNaira } from "./money";
import { fitPage, pageSlice, type Paging } from "./paging";
import { financeScope } from "./financeScope";
import { cleanFilters, drillHref, type DrillFilters, type DrillKind } from "./drill";
import type { Trigger } from "./rules";

/** One cell of a drill-down table. Plain data, so the page can render it on the server. */
export interface DrillCell { text: string; tone?: "ok" | "warn" | "bad" | "mute" | "info"; num?: boolean; href?: string }
export interface DrillRow { id: string; href?: string; cells: DrillCell[] }
export interface DrillResult {
  kind: DrillKind; title: string; icon: string; columns: string[];
  rows: DrillRow[]; total: number; page: number; chips: string[]; empty: string;
}

const NONE = "00000000-0000-0000-0000-000000000000";
const inList = (col: SQL, ids: string[]) => ids.length ? sql`${col} in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql`false`;
const strList = (vals: string[]) => sql.join(vals.map((x) => sql`${x}`), sql`, `);
const lagos = (d: unknown) => d ? new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(String(d))) : "—";
const label = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const n = (x: unknown) => (x == null ? 0 : Number(x));

/** Organisations whose trips and alarms this viewer may drill into: all (null), or a list. Operator admins see exactly the organisations their reports cover. */
export type OpsScope = { all: true } | { all: false; tenantIds: string[]; incidentIds: string[] };
export async function opsScope(v: Viewer): Promise<OpsScope> {
  if (v.isSuperAdmin || isCentral(v)) return { all: true };
  const owner = tenantIdsWith(v, ["owner_admin"]);
  const tenantIds = owner.length ? owner : tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]);
  let incidentIds: string[] = [];
  const ag = agencyIds(v);
  if (!tenantIds.length && ag.length) {
    const g = await db.execute<{ id: string }>(sql`select incident_id as id from agency_grants where ${inList(sql`agency_tenant_id`, ag)} and expires_at > now()`);
    incidentIds = g.map((x) => String(x.id));
  }
  return { all: false, tenantIds, incidentIds };
}
export const canSeeOps = (s: OpsScope) => s.all || s.tenantIds.length > 0 || s.incidentIds.length > 0;

/** Fleet and compliance lists: the same organisations the Reports page covers (null = every organisation). */
export const fleetScope = (v: Viewer) => reportScope(v);
const canSeeFleet = (v: Viewer) => v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).length > 0;

async function operatorName(id: string | undefined, allowed: (id: string) => boolean): Promise<string | null> {
  if (!id || !allowed(id)) return null;
  const [r] = await db.execute<{ name: string }>(sql`select name from tenants where id = ${id}::uuid`);
  return r ? String(r.name) : null;
}
function periodChip(f: DrillFilters): string | null {
  if (f.from && f.to) return f.from === f.to ? f.from : `${f.from} to ${f.to}`;
  if (f.from) return `from ${f.from}`;
  return f.to ? `until ${f.to}` : null;
}
const dateConds = (col: SQL, f: DrillFilters): SQL[] => [
  ...(f.from ? [sql`${col} >= ${lagosDateTime(f.from, "00:00").toISOString()}::timestamptz`] : []),
  ...(f.to ? [sql`${col} < ${lagosDateTime(addDays(f.to, 1), "00:00").toISOString()}::timestamptz`] : []),
];

/** Runs one drill-down. Returns null when the viewer may not see this kind of list at all (the page then shows "Forbidden"). */
export async function runDrill(v: Viewer, kind: DrillKind, rawFilters: Record<string, unknown> | URLSearchParams, paging: Paging): Promise<DrillResult | null> {
  const f = cleanFilters(kind, rawFilters);
  switch (kind) {
    case "trips": return tripsDrill(v, f, paging);
    case "incidents": return incidentsDrill(v, f, paging);
    case "vehicles": return vehiclesDrill(v, f, paging);
    case "drivers": return driversDrill(v, f, paging);
    case "routes": return routesDrill(v, f, paging);
    case "parks": return parksDrill(v, f, paging);
    case "compliance": return complianceDrill(v, f, paging);
    case "fares": return faresDrill(v, f, paging);
    case "zone_events": return zoneEventsDrill(v, f, paging);
  }
}

/* ---------------- trips ---------------- */
export function tripConds(f: DrillFilters, scope: OpsScope): SQL[] {
  const c: SQL[] = [];
  if (!scope.all) c.push(scope.tenantIds.length || scope.incidentIds.length
    ? sql`(${sql.join([
      ...(scope.tenantIds.length ? [inList(sql`t.tenant_id`, scope.tenantIds)] : []),
      ...(scope.incidentIds.length ? [sql`t.id in (select i.trip_id from incidents i where ${inList(sql`i.id`, scope.incidentIds)} and i.trip_id is not null)`] : []),
    ], sql` or `)})` : sql`false`);
  if (f.operator) c.push(sql`t.tenant_id = ${f.operator}::uuid`);
  if (f.route) c.push(sql`t.route_id = ${f.route}::uuid`);
  if (f.vehicle) c.push(sql`t.vehicle_id = ${f.vehicle}::uuid`);
  if (f.park) c.push(sql`t.park_id = ${f.park}::uuid`);
  if (f.status) c.push(sql`t.status::text in (${strList(f.status.split(","))})`);
  c.push(...dateConds(sql`t.scheduled_at`, f));
  if (f.departed) c.push(sql`t.departed_at is not null`);
  if (f.arrived) c.push(sql`t.arrived_at is not null`);
  if (f.onTime) c.push(sql`t.departed_at is not null and t.departed_at <= t.scheduled_at + interval '15 minutes'`);
  if (f.late) c.push(sql`t.departed_at is not null and t.departed_at > t.scheduled_at + interval '15 minutes'`);
  if (f.delayed) c.push(sql`t.delayed_until is not null`);
  if (f.scheduled) c.push(sql`t.schedule_id is not null`);
  if (f.boarded) c.push(sql`exists (select 1 from passengers x where x.trip_id = t.id and x.boarding_status = 'boarded')`);
  if (f.revenue) c.push(sql`exists (select 1 from passengers x where x.trip_id = t.id and x.boarding_status in ('booked','boarded'))`);
  return c;
}
async function tripsDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  const scope = await opsScope(v);
  if (!canSeeOps(scope)) return null;
  const where = sql.join(tripConds(f, scope).length ? tripConds(f, scope) : [sql`true`], sql` and `);
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from trips t where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`
    select t.id, t.code, t.status, t.kind, t.scheduled_at, t.departed_at, t.delayed_until, te.name as operator, r.name as route, v.plate, t.tenant_id,
      (select count(*)::int from passengers x where x.trip_id = t.id and x.boarding_status = 'boarded') as boarded,
      (select coalesce(sum(coalesce(x.fare_paid_kobo, t.fare_kobo, r.fare_kobo)), 0)::bigint from passengers x where x.trip_id = t.id and x.boarding_status in ('booked','boarded')) as revenue
    from trips t join tenants te on te.id = t.tenant_id join routes r on r.id = t.route_id join vehicles v on v.id = t.vehicle_id
    where ${where} order by t.scheduled_at desc limit ${pg.size} offset ${pg.offset}`);
  const runner = (tid: string) => v.isSuperAdmin || tenantIdsWith(v, ["owner_admin", "park_clerk", "control_operator"]).includes(tid);
  const tone = (s: string) => (s === "departed" || s === "arrived" ? "ok" : s === "cancelled" ? "bad" : s === "boarding" ? "info" : "mute") as DrillCell["tone"];
  const chips = await filterChips(v, f, scope);
  return {
    kind: "trips", title: "Trips", icon: "Activity", total: n(total), page: pg.page, chips, empty: "No trips match.",
    columns: ["Trip", "Operator", "Route", "Vehicle", "Scheduled", "Status", "Boarded", "Revenue"],
    rows: rows.map((r) => ({
      id: String(r.id), href: r.kind !== "private" && runner(String(r.tenant_id)) ? `/park/trips/${r.id}` : `/trips/${r.id}`,
      cells: [{ text: String(r.code), num: true }, { text: String(r.operator) }, { text: String(r.route) }, { text: String(r.plate), num: true }, { text: lagos(r.scheduled_at), num: true },
        { text: r.delayed_until && (r.status === "scheduled" || r.status === "boarding") ? "Delayed" : label(String(r.status)), tone: tone(String(r.status)) }, { text: String(n(r.boarded)), num: true }, { text: formatNaira(n(r.revenue)), num: true }],
    })),
  };
}

/* ---------------- incidents ---------------- */
export function incidentConds(f: DrillFilters, scope: OpsScope): SQL[] {
  const c: SQL[] = [];
  if (!scope.all) {
    const ors: SQL[] = [];
    if (scope.tenantIds.length) ors.push(inList(sql`i.tenant_id`, scope.tenantIds));
    if (scope.incidentIds.length) ors.push(inList(sql`i.id`, scope.incidentIds));
    c.push(ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`);
  }
  if (f.operator) c.push(sql`i.tenant_id = ${f.operator}::uuid`);
  if (f.trip) c.push(sql`i.trip_id = ${f.trip}::uuid`);
  if (f.status) c.push(sql`i.status::text in (${strList(f.status.split(","))})`);
  if (f.trigger) c.push(sql`i.trigger::text = ${f.trigger}`);
  if (f.severity) c.push(sql`i.severity::text = ${f.severity}`);
  c.push(...dateConds(sql`i.created_at`, f));
  if (f.escalated) c.push(sql`i.escalation_level > 0`);
  if (f.ackMissed) c.push(sql`(i.ack_at is null and i.ack_deadline < now() or i.ack_at > i.ack_deadline)`);
  if (f.confirmed) c.push(sql`(i.status = 'confirmed' or (i.status = 'closed' and i.confirmed_at is not null))`);
  return c;
}
async function incidentsDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  const scope = await opsScope(v);
  if (!canSeeOps(scope)) return null;
  const conds = incidentConds(f, scope);
  const where = sql.join(conds.length ? conds : [sql`true`], sql` and `);
  const base = sql`from incidents i join tenants te on te.id = i.tenant_id join vehicles v on v.id = i.vehicle_id left join trips t on t.id = i.trip_id`;
  const cols = sql`i.id, i.created_at, i.trigger, i.severity, i.status, i.escalation_level, i.lat, i.lon, te.name as operator, v.plate, t.code as trip_code`;
  let list: Record<string, unknown>[]; let total: number; let page = paging.page;
  if (f.town) {
    // Hotspot rows: the nearest town is worked out from coordinates, as the report does.
    const all = await db.execute<Record<string, unknown>>(sql`select ${cols} ${base} where ${where} and i.lat is not null and i.lon is not null order by i.created_at desc limit 20000`);
    const hit = all.filter((r) => { const t = nearestTown([Number(r.lon), Number(r.lat)]); return t.name === f.town && (!f.state || t.state === f.state); });
    total = hit.length; const pg = fitPage(paging, total); page = pg.page; list = hit.slice(pg.offset, pg.offset + pg.size);
  } else {
    const [{ n: cnt } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n ${base} where ${where}`);
    total = n(cnt); const pg = fitPage(paging, total); page = pg.page;
    list = await db.execute<Record<string, unknown>>(sql`select ${cols} ${base} where ${where} order by i.created_at desc limit ${pg.size} offset ${pg.offset}`);
  }
  const sev = (s: string) => (s === "high" ? "bad" : s === "medium" ? "warn" : "mute") as DrillCell["tone"];
  const st = (s: string) => (s === "open" ? "bad" : s === "acknowledged" || s === "confirmed" ? "warn" : s === "false_alarm" ? "mute" : "ok") as DrillCell["tone"];
  return {
    kind: "incidents", title: "Alarms", icon: "Siren", total, page, chips: await filterChips(v, f, scope), empty: "No alarms match.",
    columns: ["Raised", "Alarm", "Severity", "Status", "Operator", "Vehicle", "Trip"],
    rows: list.map((r) => ({
      id: String(r.id), href: `/incidents/${r.id}`,
      cells: [{ text: lagos(r.created_at), num: true }, { text: TRIGGER_LABEL[String(r.trigger) as Trigger] ?? label(String(r.trigger)) }, { text: label(String(r.severity)), tone: sev(String(r.severity)) },
        { text: label(String(r.status)) + (n(r.escalation_level) > 0 ? ` · ×${n(r.escalation_level)}` : ""), tone: st(String(r.status)) }, { text: String(r.operator) }, { text: String(r.plate), num: true }, { text: r.trip_code ? String(r.trip_code) : "—", num: true }],
    })),
  };
}

/* ---------------- vehicles ---------------- */
async function vehiclesDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  if (!canSeeFleet(v)) return null;
  const scope = fleetScope(v);
  const today = lagosDate(new Date());
  const c: SQL[] = [f.retired ? sql`true` : sql`v.active = true`];
  if (scope !== null) c.push(inList(sql`v.tenant_id`, scope));
  if (f.operator) c.push(sql`v.tenant_id = ${f.operator}::uuid`);
  if (f.fleet) c.push(sql`v.fleet_status = ${f.fleet}`);
  if (f.kind) c.push(sql`v.kind = ${f.kind}`);
  if (f.expired === "insurance") c.push(sql`v.insurance_expires ~ ${"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"} and v.insurance_expires < ${today}`);
  if (f.expired === "roadworthiness") c.push(sql`v.roadworthiness_expires ~ ${"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"} and v.roadworthiness_expires < ${today}`);
  const where = sql.join(c, sql` and `);
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from vehicles v where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`
    select v.id, v.plate, v.kind, v.seats, v.insurance_expires, v.roadworthiness_expires, v.fleet_status, v.active, v.tenant_id, te.name as operator,
      (select count(*)::int from zone_events ze where ze.vehicle_id = v.id) as zone_events
    from vehicles v join tenants te on te.id = v.tenant_id where ${where} order by te.name, v.plate limit ${pg.size} offset ${pg.offset}`);
  const exp = (d: unknown) => (d && String(d) < today ? { text: `${d} · expired`, tone: "warn" as const, num: true } : { text: d ? String(d) : "—", num: true });
  return {
    kind: "vehicles", title: "Vehicles", icon: "Truck", total: n(total), page: pg.page, chips: await filterChips(v, f, null), empty: "No vehicles match.",
    columns: ["Plate", "Operator", "Type", "Seats", "Insurance", "Roadworthiness", "Status", "Zone events"],
    rows: rows.map((r) => ({
      id: String(r.id), href: `/console?t=${r.tenant_id}`,
      cells: [{ text: String(r.plate), num: true }, { text: String(r.operator) }, { text: label(String(r.kind)) }, { text: String(r.seats ?? "—"), num: true }, exp(r.insurance_expires), exp(r.roadworthiness_expires),
        { text: r.active === false ? "Retired" : label(String(r.fleet_status ?? "active")), tone: r.active === false || r.fleet_status === "decommissioned" ? "bad" : r.fleet_status === "maintenance" ? "warn" : "ok" },
        { text: String(n(r.zone_events)), num: true, href: n(r.zone_events) ? drillHref("zone_events", { vehicle: String(r.id) }) : undefined }],
    })),
  };
}

/* ---------------- drivers (names only; licence and NIN numbers are never listed) ---------------- */
async function driversDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  if (!canSeeFleet(v)) return null;
  const scope = fleetScope(v);
  const today = lagosDate(new Date());
  const c: SQL[] = [f.retired ? sql`true` : sql`u.status = 'active'`];
  if (scope !== null) c.push(inList(sql`d.tenant_id`, scope));
  if (f.operator) c.push(sql`d.tenant_id = ${f.operator}::uuid`);
  if (f.nin === "unverified") c.push(sql`d.nin_verified = false`);
  if (f.licence === "expired") c.push(sql`d.license_expires ~ ${"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"} and d.license_expires < ${today}`);
  const where = sql.join(c, sql` and `);
  const from = sql`from drivers d join users u on u.id = d.user_id join tenants te on te.id = d.tenant_id`;
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n ${from} where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`select d.user_id as id, u.display_name as name, u.status, d.license_expires, d.nin_verified, d.tenant_id, te.name as operator ${from} where ${where} order by te.name, u.display_name limit ${pg.size} offset ${pg.offset}`);
  return {
    kind: "drivers", title: "Drivers", icon: "UserRound", total: n(total), page: pg.page, chips: await filterChips(v, f, null), empty: "No drivers match.",
    columns: ["Driver", "Operator", "Licence expiry", "NIN", "Status"],
    rows: rows.map((r) => ({
      id: String(r.id), href: `/console?t=${r.tenant_id}`,
      cells: [{ text: String(r.name) }, { text: String(r.operator) }, r.license_expires && String(r.license_expires) < today ? { text: `${r.license_expires} · expired`, tone: "warn" as const, num: true } : { text: r.license_expires ? String(r.license_expires) : "—", num: true },
        { text: r.nin_verified ? "Verified" : "Not verified", tone: r.nin_verified ? "ok" : "warn" }, { text: label(String(r.status)), tone: r.status === "active" ? "ok" : "mute" }],
    })),
  };
}

/* ---------------- routes ---------------- */
async function routesDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  if (!canSeeFleet(v)) return null;
  const scope = fleetScope(v);
  const c: SQL[] = [f.retired ? sql`true` : sql`r.active = true`];
  if (scope !== null) c.push(inList(sql`r.tenant_id`, scope));
  if (f.operator) c.push(sql`r.tenant_id = ${f.operator}::uuid`);
  const where = sql.join(c, sql` and `);
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from routes r where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`select r.id, r.name, r.origin, r.destination, r.expected_minutes, r.active, r.tenant_id, te.name as operator from routes r join tenants te on te.id = r.tenant_id where ${where} order by te.name, r.name limit ${pg.size} offset ${pg.offset}`);
  return {
    kind: "routes", title: "Routes", icon: "Route", total: n(total), page: pg.page, chips: await filterChips(v, f, null), empty: "No routes match.",
    columns: ["Route", "Operator", "From", "To", "Duration", "Status"],
    rows: rows.map((r) => ({
      id: String(r.id), href: `/console?t=${r.tenant_id}`,
      cells: [{ text: String(r.name) }, { text: String(r.operator) }, { text: String(r.origin) }, { text: String(r.destination) }, { text: `${Math.round(n(r.expected_minutes) / 6) / 10} h`, num: true }, { text: r.active ? "Active" : "Retired", tone: r.active ? "ok" : "mute" }],
    })),
  };
}

/* ---------------- parks ---------------- */
async function parksDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  if (!(canSeeDashboard(v) || canManageParks(v) || canSeeDirectory(v))) return null;
  const c: SQL[] = [f.retired ? sql`true` : sql`p.active = true`];
  if (f.zone) c.push(sql`coalesce(p.zone, '—') = ${f.zone}`);
  if (f.state) c.push(sql`p.state = ${f.state}`);
  if (f.operator) c.push(sql`p.tenant_id = ${f.operator}::uuid`);
  const where = sql.join(c, sql` and `);
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from parks p where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`select p.id, p.name, p.zone, p.state, p.active, te.name as operator from parks p left join tenants te on te.id = p.tenant_id where ${where} order by p.state nulls last, p.name limit ${pg.size} offset ${pg.offset}`);
  const manage = canManageParks(v);
  return {
    kind: "parks", title: "Parks", icon: "BusFront", total: n(total), page: pg.page, chips: await filterChips(v, f, null), empty: "No parks match.",
    columns: ["Park", "Zone", "State", "Owner", "Status"],
    rows: rows.map((r) => ({
      id: String(r.id), href: manage ? `/admin/parks?zone=${encodeURIComponent(String(r.zone ?? ""))}#${r.id}` : undefined,
      cells: [{ text: String(r.name) }, { text: r.zone && (r.zone as string) in ZONE_LABEL ? ZONE_LABEL[r.zone as Zone] : "Unzoned" }, { text: r.state ? String(r.state) : "—" }, { text: r.operator ? String(r.operator) : "Platform" }, { text: r.active ? "Active" : "Retired", tone: r.active ? "ok" : "mute" }],
    })),
  };
}

/* ---------------- compliance flags ---------------- */
const FLAG_KIND: Record<string, string> = { insurance: "insurance", roadworthiness: "roadworthiness", licence: "licence", nin: "driver_nin" };
async function complianceDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  if (!canSeeFleet(v)) return null;
  const scope = fleetScope(v);
  const rep = await complianceReport(operatorScope(scope, f.operator));
  let flags = rep.flags;
  if (f.kind) flags = flags.filter((x) => x.kind === FLAG_KIND[f.kind!]);
  const rows = pageSlice(flags, paging);
  const pg = fitPage(paging, flags.length);
  return {
    kind: "compliance", title: "Compliance flags", icon: "ShieldCheck", total: flags.length, page: pg.page, chips: await filterChips(v, f, null), empty: "Nothing flagged.",
    columns: ["Flag", "Item", "Operator", "Detail"],
    rows: rows.map((x, i) => ({ id: `${x.kind}-${x.subject}-${i}`, cells: [{ text: label(x.kind.replace("driver_nin", "driver NIN")), tone: "warn" as const }, { text: x.subject }, { text: x.operator }, { text: x.detail }] })),
  };
}
/** Narrow a scope list to one organisation, never widening it (an organisation outside the scope gives an empty scope). */
export function operatorScope(scope: string[] | null, operator?: string): string[] | null {
  if (!operator) return scope;
  if (scope === null) return [operator];
  return scope.includes(operator) ? [operator] : [];
}

/* ---------------- fares (the revenue ledger: money only, no passenger identity) ---------------- */
async function faresDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  const scope = financeScope(v);
  if (scope === undefined) return null;
  const c: SQL[] = [];
  if (scope !== null) c.push(inList(sql`s.tenant_id`, scope));
  if (f.operator) c.push(sql`s.tenant_id = ${f.operator}::uuid`);
  if (f.from) c.push(sql`s.service_date >= ${f.from}`);
  if (f.to) c.push(sql`s.service_date <= ${f.to}`);
  if (f.channel) c.push(sql`s.channel = ${f.channel}`);
  if (f.status) c.push(sql`s.status = ${f.status}`);
  if (f.settlement) c.push(sql`s.settlement_id = ${f.settlement}::uuid`);
  const where = sql.join(c.length ? c : [sql`true`], sql` and `);
  const [{ n: total } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from revenue_shares s where ${where}`);
  const pg = fitPage(paging, n(total));
  const rows = await db.execute<Record<string, unknown>>(sql`
    select s.id, s.service_date, s.channel, s.gross_kobo, s.fee_kobo, s.operator_kobo, s.status, te.name as operator, t.code, t.id as trip_id
    from revenue_shares s join tenants te on te.id = s.tenant_id left join trips t on t.id = s.trip_id
    where ${where} order by s.service_date desc, s.created_at desc limit ${pg.size} offset ${pg.offset}`);
  return {
    kind: "fares", title: "Fares", icon: "Receipt", total: n(total), page: pg.page, chips: await filterChips(v, f, null), empty: "No fares match.",
    columns: ["Day", "Operator", "Trip", "Channel", "Fare", "Fee", "Operator share", "Status"],
    rows: rows.map((r) => ({
      id: String(r.id),
      cells: [{ text: String(r.service_date), num: true }, { text: String(r.operator) }, { text: r.code ? String(r.code) : "—", num: true }, { text: label(String(r.channel)) },
        { text: formatNaira(n(r.gross_kobo)), num: true }, { text: formatNaira(n(r.fee_kobo)), num: true }, { text: formatNaira(n(r.operator_kobo)), num: true },
        { text: label(String(r.status)), tone: r.status === "settled" ? "ok" : "warn" }],
    })),
  };
}

/* ---------------- filter chips ---------------- */
async function filterChips(v: Viewer, f: DrillFilters, scope: OpsScope | null): Promise<string[]> {
  const chips: string[] = [];
  const period = periodChip(f); if (period) chips.push(period);
  if (f.operator) {
    const fin = financeScope(v);
    const allowed = (id: string) => scope ? (scope.all || scope.tenantIds.includes(id)) : (fleetScope(v) === null || fleetScope(v)!.includes(id) || fin === null || !!fin?.includes(id)) || v.isSuperAdmin;
    chips.push(await operatorName(f.operator, allowed) ?? "Operator");
  }
  if (f.status) chips.push(f.status.split(",").map(label).join(" or "));
  if (f.trigger) chips.push(TRIGGER_LABEL[f.trigger as Trigger] ?? f.trigger);
  if (f.severity) chips.push(`${label(f.severity)} severity`);
  if (f.departed) chips.push("Departed");
  if (f.arrived) chips.push("Arrived");
  if (f.onTime) chips.push("On time (≤15 min late)");
  if (f.late) chips.push("Late (>15 min)");
  if (f.delayed) chips.push("Delayed");
  if (f.scheduled) chips.push("From schedules");
  if (f.boarded) chips.push("With boarded passengers");
  if (f.revenue) chips.push("With fares");
  if (f.escalated) chips.push("Escalated");
  if (f.ackMissed) chips.push("Missed acknowledge deadline");
  if (f.confirmed) chips.push("Confirmed emergencies");
  if (f.town) chips.push(`Near ${f.town}${f.state ? `, ${f.state}` : ""}`);
  if (f.fleet) chips.push(label(f.fleet));
  if (f.kind) chips.push(label(f.kind));
  if (f.expired) chips.push(`Expired ${f.expired}`);
  if (f.nin === "unverified") chips.push("NIN not verified");
  if (f.licence === "expired") chips.push("Licence expired");
  if (f.zone) chips.push(f.zone in ZONE_LABEL ? ZONE_LABEL[f.zone as Zone] : "Unzoned");
  if (f.state && !f.town) chips.push(f.state);
  if (f.retired) chips.push("Including retired");
  if (f.channel) chips.push(label(f.channel));
  if (f.settlement) chips.push("One statement");
  return chips;
}

/* ---------------- zone events (geofence entry and exit history) ---------------- */
async function zoneEventsDrill(v: Viewer, f: DrillFilters, paging: Paging): Promise<DrillResult | null> {
  const { canSeeZoneHistory } = await import("./geofence/access");
  if (!canSeeZoneHistory(v)) return null;
  const { zoneEvents, EVENT_LABEL, OUTCOME_LABEL, OUTCOME_TONE } = await import("./geofence/history");
  const r = await zoneEvents(v, f, paging);
  const chips: string[] = [];
  const period = periodChip(f); if (period) chips.push(period);
  const one = async (q: SQL) => { const [x] = await db.execute<{ name: string }>(q); return x ? String(x.name) : null; };
  if (f.geofence) chips.push((await one(sql`select name from geofences where id = ${f.geofence}::uuid`)) ?? "Zone");
  if (f.vehicle) chips.push((await one(sql`select plate as name from vehicles where id = ${f.vehicle}::uuid`)) ?? "Vehicle");
  if (f.trip) chips.push((await one(sql`select code as name from trips where id = ${f.trip}::uuid`)) ?? "Trip");
  if (f.event) chips.push(EVENT_LABEL[f.event] ?? f.event);
  if (f.type) chips.push(label(f.type));
  return {
    kind: "zone_events", title: "Zone events", icon: "Hexagon", total: r.total, page: r.page, chips, empty: "No zone events match.",
    columns: ["When (WAT)", "Event", "Zone", "Type", "Vehicle", "Trip", "Operator", "Outcome"],
    rows: r.rows.map((e) => ({
      id: e.id, href: e.geofenceId ? `/admin/geofences/${e.geofenceId}` : undefined,
      cells: [{ text: lagos(e.at), num: true }, { text: `${EVENT_LABEL[e.event] ?? e.event}${e.dwellMin ? ` · ${e.dwellMin} min` : ""}` }, { text: e.zoneName, href: e.geofenceId ? `/admin/geofences/${e.geofenceId}` : undefined }, { text: e.kindLabel },
        { text: e.plate, num: true, href: drillHref("zone_events", { vehicle: e.vehicleId }) }, { text: e.tripCode ?? "—", num: true, href: e.tripId ? drillHref("zone_events", { trip: e.tripId }) : undefined }, { text: e.operator },
        { text: OUTCOME_LABEL[e.outcome] ?? e.outcome, tone: OUTCOME_TONE[e.outcome] ?? "mute", href: e.incidentId ? `/incidents/${e.incidentId}` : undefined }],
    })),
  };
}
