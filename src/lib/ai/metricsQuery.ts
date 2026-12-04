/**
 * Runs one whitelisted analytics query (metrics.ts) in SQL. The model only chooses names from the catalogue; every SQL
 * fragment here is fixed, filter values are bound parameters, and each entity applies the same access check and tenant
 * scope as the page that shows that data (fleet and trips: the operator's own tenants; incidents: the control-room scope
 * including agency grants; money: financeScope; organisations: the viewer's memberships). No personal data is selected:
 * no passenger or driver names, phones, NIN or free text, only counts, sums, averages and operator/route/plate labels.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { canManageAdvisories, canManageParks, isCentral, tenantIdsWith } from "@/lib/permissions";
import { DISPATCH_STATUSES, OPEN_DISPATCH } from "@/lib/ambulance";
import { isLandmarkKind, LANDMARK_KINDS } from "@/lib/landmarkKinds";
import { allowedPages, canUseControlRoom } from "@/lib/nav";
import { financeScope } from "@/lib/financeScope";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import { matchState, NG_ZONES, resolveRegion, STATE_LABEL, type NgZone } from "@/lib/ngGeo";
import type { Trigger } from "@/lib/rules";
import { maskPii } from "./mask";
import { areaCond } from "@/lib/area/sql";
import type { Area } from "@/lib/area/geometry";
import { safeLinks } from "./copilotShared";
import { canSeeZoneHistory, seesAllZones, zoneEventWhere } from "@/lib/geofence/access";
import { CATALOG, composeMetricAnswer, ENTITIES, metricTable, metricTitle, type Entity, type MetricData, type MetricGroup, type MetricSpec, type MPeriod } from "./metrics";

const has = (v: Viewer, ...roles: string[]) => v.memberships.some((m) => roles.includes(m.role));
const OPS_ROLES = ["owner_admin", "control_operator", "park_clerk"] as const;
const fleetAccess = (v: Viewer) => v.isSuperAdmin || isCentral(v) || has(v, "owner_admin", "control_operator");
const departuresAccess = (v: Viewer) => v.isSuperAdmin || has(v, "park_clerk", "owner_admin", "control_operator", "central_operator");

/** Which entities this viewer may query (same rules as the list tools and the pages). */
export const ENTITY_ACCESS: Record<Entity, (v: Viewer) => boolean> = {
  vehicles: fleetAccess, drivers: fleetAccess, routes: fleetAccess,
  operators: (v) => v.isSuperAdmin || isCentral(v) || has(v, "owner_admin", "control_operator", "park_clerk"),
  parks: (v) => canManageParks(v) || canUseControlRoom(v) || has(v, "park_clerk", "park_manager"),
  trips: departuresAccess,
  incidents: (v) => canUseControlRoom(v),
  settlements: (v) => financeScope(v) !== undefined,
  // Same rules as the pages: private trips are watched by the central room; landmarks by corridor admins and central;
  // ambulance requests follow the incident scope of the control room; ambulance providers are super-admin only.
  private_trips: (v) => v.isSuperAdmin || isCentral(v),
  landmarks: (v) => canManageAdvisories(v),
  ambulance_jobs: (v) => canUseControlRoom(v),
  ambulance_providers: (v) => v.isSuperAdmin,
  // Zone history follows the geofence pages: operator staff for their own vehicles, corridor admins for platform zones, central and super admin for all.
  zone_events: (v) => canSeeZoneHistory(v),
};
export const entitiesFor = (v: Viewer): Entity[] => ENTITIES.filter((e) => ENTITY_ACCESS[e](v));
export const ENTITY_OWNER: Record<Entity, string> = {
  vehicles: "your operator admin", drivers: "your operator admin", routes: "your operator admin", operators: "the platform super admin", parks: "your operator admin",
  trips: "your park clerk or operator admin", incidents: "your control room supervisor or operator admin", settlements: "your finance team or the super admin",
  private_trips: "the central room or the super admin", landmarks: "a corridor admin or the central room", ambulance_jobs: "your control room supervisor", ambulance_providers: "the platform super admin",
  zone_events: "your operator admin or the central room",
};

/** Tenant ids the viewer's fleet and trip data is limited to (null = every tenant). Same rule as scopeFor in lib/live. */
const dataTenantIds = (v: Viewer): string[] | null => (v.isSuperAdmin || isCentral(v) ? null : tenantIdsWith(v, [...OPS_ROLES]));

const DAY = 86_400_000;
/** [from, to) in Lagos time, the previous window of the same length, and the words used in answers. */
export function metricRange(p: MPeriod, now = new Date()): { from: Date; to: Date; prevFrom: Date; label: string; prevLabel: string } | null {
  const mid = new Date(Math.floor((now.getTime() + 3_600_000) / DAY) * DAY - 3_600_000);
  const end = new Date(mid.getTime() + DAY);
  const back = (days: number, label: string, prevLabel: string) => ({ from: new Date(end.getTime() - days * DAY), to: end, prevFrom: new Date(end.getTime() - 2 * days * DAY), label, prevLabel });
  switch (p) {
    case "today": return { from: mid, to: end, prevFrom: new Date(mid.getTime() - DAY), label: "today", prevLabel: "yesterday" };
    case "yesterday": return { from: new Date(mid.getTime() - DAY), to: mid, prevFrom: new Date(mid.getTime() - 2 * DAY), label: "yesterday", prevLabel: "the day before" };
    case "week": return back(7, "in the last 7 days", "the previous 7 days");
    case "month": return back(30, "in the last 30 days", "the previous 30 days");
    case "quarter": return back(90, "in the last 90 days", "the previous 90 days");
    case "year": return back(365, "in the last 12 months", "the previous 12 months");
    default: return null;
  }
}
const lagosDate = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);
const ZONE_OF = (st: string | null): string | null => (st ? ((Object.keys(NG_ZONES) as NgZone[]).find((z) => (NG_ZONES[z] as readonly string[]).includes(st)) ?? null) : null);
const ZONE_CODE: Record<string, string> = { NC: "North-Central", NE: "North-East", NW: "North-West", SE: "South-East", SS: "South-South", SW: "South-West" };
const TRIGGERS = Object.keys(TRIGGER_LABEL);
const TRIP_STATUS = ["scheduled", "boarding", "departed", "arrived", "cancelled"];
const INC_STATUS = ["open", "acknowledged", "confirmed", "false_alarm", "closed"];

type Built = { from: SQL; where: SQL[]; measures: Record<string, { expr: SQL; n?: SQL }>; dims: Record<string, { expr: SQL; key?: SQL }>; time?: { col: SQL; date?: boolean }; periodWhere?: (from: Date, to: Date) => SQL };

function timeDims(col: SQL, isDate = false): Record<string, { expr: SQL; key: SQL }> {
  const x = isDate ? sql`(${col})::date::timestamp` : sql`(${col} at time zone 'Africa/Lagos')`;
  return {
    day: { expr: sql`to_char(date_trunc('day', ${x}), 'YYYY-MM-DD')`, key: sql`to_char(date_trunc('day', ${x}), 'YYYY-MM-DD')` },
    week: { expr: sql`to_char(date_trunc('week', ${x}), 'YYYY-MM-DD')`, key: sql`to_char(date_trunc('week', ${x}), 'YYYY-MM-DD')` },
    month: { expr: sql`to_char(date_trunc('month', ${x}), 'YYYY-MM')`, key: sql`to_char(date_trunc('month', ${x}), 'YYYY-MM')` },
    hour: { expr: sql`lpad(extract(hour from ${x})::int::text, 2, '0') || ':00'`, key: sql`lpad(extract(hour from ${x})::int::text, 2, '0')` },
    weekday: { expr: sql`trim(to_char(${x}, 'Dy'))`, key: sql`extract(isodow from ${x})::int::text` },
  };
}
const expiry = (col: SQL) => sql`case when ${col} is null or ${col} = '' then 'No date' when ${col} < to_char(now() at time zone 'Africa/Lagos', 'YYYY-MM-DD') then 'Expired' when ${col} < to_char(now() at time zone 'Africa/Lagos' + interval '30 days', 'YYYY-MM-DD') then 'Expires within 30 days' else 'Valid' end`;
const inIds = (col: SQL, ids: string[] | null): SQL | null => (ids === null ? null : ids.length ? sql`${col} in (${list(ids)})` : sql`false`);

class SpecError extends Error {}

/**
 * Where each entity is on the map, for the geometry filter. Vehicles, drivers and operators count when one of their
 * trips is on the road (or boarding at a park) inside the area; trips by their origin park or last position; incidents
 * and ambulance requests by the incident position; parks, landmarks and ambulance bases by their own point.
 * Finance and routes have no single position and return null (the caller explains that).
 */
const ON_ROAD_IN = (a: Area, link: SQL) => sql`exists (select 1 from trips tx left join parks px on px.id = tx.park_id where ${link} and tx.status in ('boarding','departed') and ${areaCond(a, sql`coalesce(tx.last_lon, px.lon)`, sql`coalesce(tx.last_lat, px.lat)`)})`;
export function areaWhere(e: Entity, a: Area): SQL | null {
  switch (e) {
    case "vehicles": return ON_ROAD_IN(a, sql`tx.vehicle_id = vh.id`);
    case "drivers": return ON_ROAD_IN(a, sql`tx.driver_user_id = d.user_id`);
    case "operators": return ON_ROAD_IN(a, sql`tx.tenant_id = t.id`);
    case "parks": return areaCond(a, sql`p.lon`, sql`p.lat`);
    case "trips": return sql`(exists (select 1 from parks px where px.id = tr.park_id and ${areaCond(a, sql`px.lon`, sql`px.lat`)}) or (tr.last_lat is not null and ${areaCond(a, sql`tr.last_lon`, sql`tr.last_lat`)}))`;
    case "incidents": case "ambulance_jobs": return sql`(i.lat is not null and ${areaCond(a, sql`i.lon`, sql`i.lat`)})`;
    case "private_trips": return sql`(tr.last_lat is not null and ${areaCond(a, sql`tr.last_lon`, sql`tr.last_lat`)})`;
    case "landmarks": return areaCond(a, sql`l.lon`, sql`l.lat`);
    case "ambulance_providers": return areaCond(a, sql`ap.base_lon`, sql`ap.base_lat`);
    case "zone_events": return sql`(e.lat is not null and ${areaCond(a, sql`e.lon`, sql`e.lat`)})`;
    default: return null;
  }
}

/** Visible operators with their state and zone resolved in code (free-text states such as "Lagos State" or "abuja"). */
/** Free-text state columns (landmarks, ambulance bases, private trips) resolved to a state and zone in code. */
async function stateValues(query: SQL): Promise<SQL> {
  const rows = await db.execute<{ raw: string | null }>(query);
  const vals = [...rows].filter((r) => r.raw != null).map((r) => { const st = matchState(r.raw).value; return sql`(${r.raw}::text, ${st}::text, ${ZONE_OF(st)}::text)`; });
  return vals.length ? sql`(values ${sql.join(vals, sql`, `)})` : sql`(select null::text, null::text, null::text where false)`;
}
/** Private travellers live under one internal tenant; they are not an operator and are left out of fleet and operator figures. */
const NOT_PRIVATE = sql`t.slug <> 'private-travellers'`;

async function geoValues(ids: string[] | null): Promise<SQL> {
  const rows = await db.execute<{ id: string; state: string | null }>(sql`select id::text as id, state from tenants where type in ('company','park','fleet') ${ids === null ? sql`` : ids.length ? sql`and id in (${list(ids)})` : sql`and false`}`);
  const vals = [...rows].map((r) => { const st = matchState(r.state).value; return sql`(${r.id}::uuid, ${st}::text, ${ZONE_OF(st)}::text)`; });
  return vals.length ? sql`(values ${sql.join(vals, sql`, `)})` : sql`(select null::uuid, null::text, null::text where false)`;
}

async function build(v: Viewer, spec: MetricSpec): Promise<{ b: Built; scopeLabel: string; links: string[]; filterLabel: string[] }> {
  const f = spec.filters;
  const filterLabel: string[] = [];
  const operatorScope = (ids: string[] | null) => {
    if (ids === null) return "across all operators";
    if (ids.length === 1) return `for ${v.memberships.find((m) => m.tenantId === ids[0])?.tenantName ?? "your operator"}`;
    return `across the ${ids.length} operators you can see`;
  };
  const region = f.region ? resolveRegion(f.region) : null;
  if (f.region && !region) throw new SpecError(`I don't recognise the region "${f.region}". Try a state, a zone such as North-East, or "north"/"south".`);
  if (region) filterLabel.push(region.label);
  const regionWhere = region ? sql`g.st in (${list(region.states)})` : null;
  const opWhere = f.operator ? sql`t.name ilike ${like(f.operator)}` : null;
  const vehWhere = f.vehicle ? (filterLabel.push(`plate matching “${f.vehicle}”`), sql`vh.plate ilike ${like(f.vehicle)}`) : null;
  const routeWhere = f.route ? (filterLabel.push(`route matching “${f.route}”`), sql`(r.name ilike ${like(f.route)} or r.origin ilike ${like(f.route)} or r.destination ilike ${like(f.route)})`) : null;
  const keep = (...xs: (SQL | null)[]) => xs.filter((x): x is SQL => !!x);
  const opDims = { operator: { expr: sql`t.name`, key: sql`t.id::text` }, state: { expr: sql`coalesce(g.st, 'Not recorded')` }, zone: { expr: sql`coalesce(g.zone, 'Not recorded')` } };

  switch (spec.entity) {
    case "vehicles": case "drivers": case "routes": {
      const ids = dataTenantIds(v);
      const geo = await geoValues(ids);
      if (spec.entity === "vehicles") {
        let status: SQL | null = null;
        if (f.status) { status = sql`vh.fleet_status = ${f.status.toLowerCase()}`; filterLabel.push(`status ${f.status}`); }
        const kind = f.kind ? (filterLabel.push(`type ${f.kind}`), sql`vh.kind ilike ${f.kind}`) : null;
        return {
          scopeLabel: operatorScope(ids), links: ["/console#vehicles-and-trackers", "/dashboard#compliance-flags"], filterLabel,
          b: {
            from: sql`vehicles vh join tenants t on t.id = vh.tenant_id left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
            where: keep(sql`vh.active`, NOT_PRIVATE, inIds(sql`vh.tenant_id`, ids), regionWhere, opWhere, status, kind),
            measures: { count: { expr: sql`count(*)` }, seats: { expr: sql`coalesce(sum(vh.seats), 0)` }, avg_seats: { expr: sql`avg(vh.seats)`, n: sql`count(vh.seats)` } },
            dims: { ...opDims, kind: { expr: sql`coalesce(nullif(vh.kind, ''), 'Not recorded')` }, status: { expr: sql`coalesce(vh.fleet_status, 'active')` }, model: { expr: sql`coalesce(nullif(trim(vh.model), ''), 'Not recorded')` }, year: { expr: sql`coalesce(vh.year::text, 'Not recorded')` }, insurance: { expr: expiry(sql`vh.insurance_expires`) }, roadworthiness: { expr: expiry(sql`vh.roadworthiness_expires`) } },
          },
        };
      }
      if (spec.entity === "drivers") return {
        scopeLabel: operatorScope(ids), links: ["/console#drivers"], filterLabel,
        b: {
          from: sql`drivers d join tenants t on t.id = d.tenant_id left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
          where: keep(NOT_PRIVATE, inIds(sql`d.tenant_id`, ids), regionWhere, opWhere),
          measures: { count: { expr: sql`count(*)` } },
          dims: { ...opDims, licence: { expr: expiry(sql`d.license_expires`) }, nin: { expr: sql`case when d.nin_verified then 'NIN verified' when d.nin_hash is not null then 'NIN given, not verified' else 'No NIN' end` } },
        },
      };
      return {
        scopeLabel: operatorScope(ids), links: ["/console#routes", "/reports#routes"], filterLabel,
        b: {
          from: sql`routes r join tenants t on t.id = r.tenant_id left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
          where: keep(sql`r.active`, NOT_PRIVATE, inIds(sql`r.tenant_id`, ids), regionWhere, opWhere),
          measures: { count: { expr: sql`count(*)` }, avg_minutes: { expr: sql`avg(r.expected_minutes)`, n: sql`count(*)` }, avg_fare: { expr: sql`avg(r.fare_kobo) / 100.0`, n: sql`count(r.fare_kobo)` } },
          dims: { operator: opDims.operator, origin: { expr: sql`r.origin` }, destination: { expr: sql`r.destination` } },
        },
      };
    }
    case "operators": {
      const ids = v.isSuperAdmin || isCentral(v) ? null : [...new Set(v.memberships.filter((m) => m.role !== "driver").map((m) => m.tenantId))];
      const geo = await geoValues(ids);
      const status = f.status ? (filterLabel.push(`status ${f.status}`), sql`t.status = ${f.status.toLowerCase()}`) : null;
      return {
        scopeLabel: ids === null ? "on the platform" : "among the organisations you belong to", links: ["/admin/orgs"], filterLabel,
        b: {
          from: sql`tenants t left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
          where: keep(sql`t.type in ('company','park','fleet')`, NOT_PRIVATE, inIds(sql`t.id`, ids), regionWhere, status),
          measures: { count: { expr: sql`count(*)` } },
          dims: { type: { expr: sql`t.type::text` }, status: { expr: sql`t.status` }, state: opDims.state, zone: opDims.zone },
        },
      };
    }
    case "parks": {
      const ids = dataTenantIds(v);
      const st = sql`lower(regexp_replace(trim(coalesce(p.state, '')), '\\s+state$', '', 'i'))`;
      const rw = region ? sql`(${st} in (${list(region.states.flatMap((s) => (s === "FCT" ? ["fct", "abuja", "federal capital territory"] : [s.toLowerCase()])))}) or p.zone in (${list(region.zones.map((z) => Object.keys(ZONE_CODE).find((c) => ZONE_CODE[c] === z) ?? z))}))` : null;
      return {
        scopeLabel: ids === null ? "on the platform" : "across shared parks and your operators' parks", links: ["/admin/parks", "/dashboard#parks-by-zone"], filterLabel,
        b: {
          from: sql`parks p`,
          where: keep(sql`p.active`, ids === null ? null : ids.length ? sql`(p.tenant_id is null or p.tenant_id in (${list(ids)}))` : sql`p.tenant_id is null`, rw),
          measures: { count: { expr: sql`count(*)` } },
          dims: { state: { expr: sql`coalesce(nullif(initcap(${st}), ''), 'Not recorded')` }, zone: { expr: sql`coalesce(p.zone, 'Not recorded')` }, lga: { expr: sql`coalesce(nullif(trim(p.lga), ''), 'Not recorded')` } },
        },
      };
    }
    case "trips": {
      const ids = dataTenantIds(v);
      const geo = await geoValues(ids);
      let status: SQL | null = null;
      if (f.status) { const s = f.status.toLowerCase(); if (!TRIP_STATUS.includes(s)) throw new SpecError(`Trip status must be one of ${TRIP_STATUS.join(", ")}.`); status = sql`tr.status::text = ${s}`; filterLabel.push(`status ${s}`); }
      const pax = ["passengers", "load_factor"].includes(spec.measure);
      const late = sql`(tr.delayed_until is not null or (tr.departed_at is not null and tr.departed_at > tr.scheduled_at + interval '15 minutes') or (tr.status in ('scheduled','boarding') and tr.scheduled_at < now() - interval '15 minutes'))`;
      const departed = sql`tr.departed_at is not null`;
      return {
        scopeLabel: operatorScope(ids), links: ["/reports#trips-per-day", "/departures#departures-board", "/dashboard#today"], filterLabel,
        b: {
          from: sql`trips tr join tenants t on t.id = tr.tenant_id join routes r on r.id = tr.route_id join vehicles vh on vh.id = tr.vehicle_id left join ${geo} as g(tid, st, zone) on g.tid = t.id${pax ? sql` left join lateral (select count(*)::int as n from passengers p where p.trip_id = tr.id) pc on true` : sql``}`,
          where: keep(sql`tr.kind <> 'private'`, inIds(sql`tr.tenant_id`, ids), regionWhere, opWhere, routeWhere, vehWhere, status),
          measures: {
            count: { expr: sql`count(*) filter (where tr.status <> 'cancelled')` },
            departed: { expr: sql`count(*) filter (where ${departed})` },
            completed: { expr: sql`count(*) filter (where tr.status = 'arrived')` },
            cancelled: { expr: sql`count(*) filter (where tr.status = 'cancelled')` },
            delayed: { expr: sql`count(*) filter (where tr.status <> 'cancelled' and ${late})` },
            on_time_rate: { expr: sql`100.0 * count(*) filter (where ${departed} and tr.departed_at <= tr.scheduled_at + interval '15 minutes') / nullif(count(*) filter (where ${departed}), 0)`, n: sql`count(*) filter (where ${departed})` },
            avg_delay_min: { expr: sql`avg(greatest(0, extract(epoch from tr.departed_at - tr.scheduled_at) / 60)) filter (where ${departed})`, n: sql`count(*) filter (where ${departed})` },
            passengers: { expr: sql`coalesce(sum(pc.n), 0)` },
            load_factor: { expr: sql`100.0 * sum(pc.n) filter (where tr.status <> 'cancelled') / nullif(sum(vh.seats) filter (where tr.status <> 'cancelled' and vh.seats > 0), 0)`, n: sql`count(*) filter (where tr.status <> 'cancelled')` },
          },
          dims: { ...opDims, route: { expr: sql`r.name` }, origin: { expr: sql`r.origin` }, destination: { expr: sql`r.destination` }, vehicle: { expr: sql`vh.plate` }, status: { expr: sql`tr.status::text` }, ...timeDims(sql`tr.scheduled_at`) },
          time: { col: sql`tr.scheduled_at` },
          periodWhere: (a, z) => sql`tr.scheduled_at >= ${a.toISOString()}::timestamptz and tr.scheduled_at < ${z.toISOString()}::timestamptz`,
        },
      };
    }
    case "incidents": {
      const { scopeFor } = await import("@/lib/live");
      const scope = await scopeFor(v);
      const conds: SQL[] = [];
      if (!scope.all) {
        const ors: SQL[] = [];
        if (scope.tenantIds.length) ors.push(sql`i.tenant_id in (${list(scope.tenantIds)})`);
        if (scope.incidentIds.length) ors.push(sql`i.id in (${list(scope.incidentIds)})`);
        conds.push(ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`);
      }
      if (f.status) {
        const s = f.status.toLowerCase().replace(/\s+/g, "_");
        if (["open", "active", "ongoing"].includes(s)) conds.push(sql`i.status in ('open','acknowledged','confirmed')`);
        else if (["closed", "resolved"].includes(s)) conds.push(sql`i.status in ('closed','false_alarm')`);
        else if (INC_STATUS.includes(s)) conds.push(sql`i.status::text = ${s}`);
        else throw new SpecError(`Incident status must be open, closed or one of ${INC_STATUS.join(", ")}.`);
        filterLabel.push(`${s.replace("_", " ")}`);
      }
      if (f.type) { const s = f.type.toLowerCase().replace(/[\s-]+/g, "_"); if (!TRIGGERS.includes(s)) throw new SpecError(`Incident type must be one of ${TRIGGERS.join(", ")}.`); conds.push(sql`i.trigger::text = ${s}`); filterLabel.push(TRIGGER_LABEL[s as Trigger] ?? s); }
      if (f.severity) { const s = f.severity.toLowerCase(); if (!["low", "medium", "high"].includes(s)) throw new SpecError("Severity must be low, medium or high."); conds.push(sql`i.severity::text = ${s}`); filterLabel.push(`${s} severity`); }
      const ids = scope.all ? null : scope.tenantIds;
      const geo = await geoValues(scope.all ? null : [...new Set([...scope.tenantIds])]);
      return {
        scopeLabel: scope.all ? "across all operators" : scope.tenantIds.length ? operatorScope(ids) : "shared with your agency", links: ["/reports#by-trigger", "/control/search", "/control#live-trips"], filterLabel,
        b: {
          from: sql`incidents i join tenants t on t.id = i.tenant_id join vehicles vh on vh.id = i.vehicle_id left join trips tr on tr.id = i.trip_id left join routes r on r.id = tr.route_id left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
          where: [...conds, ...keep(regionWhere, opWhere, routeWhere, vehWhere)],
          measures: {
            count: { expr: sql`count(*)` },
            open: { expr: sql`count(*) filter (where i.status in ('open','acknowledged','confirmed'))` },
            high_severity: { expr: sql`count(*) filter (where i.severity = 'high')` },
            false_alarm_rate: { expr: sql`100.0 * count(*) filter (where i.status = 'false_alarm') / nullif(count(*), 0)`, n: sql`count(*)` },
            avg_ack_min: { expr: sql`avg(extract(epoch from i.ack_at - i.created_at) / 60) filter (where i.ack_at is not null)`, n: sql`count(*) filter (where i.ack_at is not null)` },
            avg_close_min: { expr: sql`avg(extract(epoch from i.closed_at - i.created_at) / 60) filter (where i.closed_at is not null)`, n: sql`count(*) filter (where i.closed_at is not null)` },
          },
          dims: { type: { expr: sql`i.trigger::text` }, severity: { expr: sql`i.severity::text` }, status: { expr: sql`replace(i.status::text, '_', ' ')` }, ...opDims, route: { expr: sql`coalesce(r.name, 'No route')` }, vehicle: { expr: sql`vh.plate` }, ...timeDims(sql`i.created_at`) },
          time: { col: sql`i.created_at` },
          periodWhere: (a, z) => sql`i.created_at >= ${a.toISOString()}::timestamptz and i.created_at < ${z.toISOString()}::timestamptz`,
        },
      };
    }
    case "settlements": {
      const ids = financeScope(v);
      if (ids === undefined) throw new Error("not_allowed");
      const status = f.status ? (filterLabel.push(`status ${f.status}`), sql`s.status = ${f.status.toLowerCase()}`) : null;
      return {
        scopeLabel: operatorScope(ids), links: ["/finance#daily-statements", "/finance#settlement"], filterLabel,
        b: {
          from: sql`settlements s join tenants t on t.id = s.tenant_id`,
          where: keep(inIds(sql`s.tenant_id`, ids), opWhere, status),
          measures: {
            gross: { expr: sql`coalesce(sum(s.online_gross_kobo + s.cash_gross_kobo), 0) / 100.0` }, online_gross: { expr: sql`coalesce(sum(s.online_gross_kobo), 0) / 100.0` },
            cash_gross: { expr: sql`coalesce(sum(s.cash_gross_kobo), 0) / 100.0` }, fees: { expr: sql`coalesce(sum(s.fee_kobo), 0) / 100.0` },
            net_payout: { expr: sql`coalesce(sum(s.net_payout_kobo), 0) / 100.0` }, fares: { expr: sql`coalesce(sum(s.fares), 0)` },
          },
          dims: { operator: opDims.operator, status: { expr: sql`s.status` }, ...timeDims(sql`s.service_date`, true) },
          time: { col: sql`s.service_date`, date: true },
          periodWhere: (a, z) => sql`s.service_date >= ${lagosDate(a)} and s.service_date < ${lagosDate(z)}`,
        },
      };
    }
    case "private_trips": {
      if (!(v.isSuperAdmin || isCentral(v))) throw new Error("not_allowed");
      const gs = await stateValues(sql`select distinct origin_state as raw from private_trips union select distinct dest_state from private_trips`);
      const live = sql`(tr.status = 'departed' and pt.ended_at is null)`;
      let status: SQL | null = null;
      if (f.status) {
        const st = f.status.toLowerCase();
        status = st === "active" || st === "departed" || st === "ongoing" ? live : st === "overdue" ? sql`pt.overdue_raised_at is not null` : ["arrived", "cancelled"].includes(st) ? sql`tr.status::text = ${st}` : null;
        if (!status) throw new SpecError("Private trip status must be active, overdue, arrived or cancelled.");
        filterLabel.push(st);
      }
      const rw = region ? sql`(o.st in (${list(region.states)}) or d.st in (${list(region.states)}))` : null;
      return {
        scopeLabel: "on the platform", links: ["/control#live-trips"], filterLabel,
        b: {
          from: sql`trips tr join private_trips pt on pt.trip_id = tr.id left join ${gs} as o(raw, st, zone) on o.raw = pt.origin_state left join ${gs} as d(raw, st, zone) on d.raw = pt.dest_state`,
          where: keep(sql`tr.kind = 'private'`, rw, status),
          measures: {
            count: { expr: sql`count(*)` }, active: { expr: sql`count(*) filter (where ${live})` }, completed: { expr: sql`count(*) filter (where tr.status = 'arrived')` },
            overdue: { expr: sql`count(*) filter (where pt.overdue_raised_at is not null)` },
            with_incident: { expr: sql`count(*) filter (where exists (select 1 from incidents i where i.trip_id = tr.id))` },
          },
          dims: {
            origin: { expr: sql`coalesce(o.st, 'Not recorded')` }, destination: { expr: sql`coalesce(d.st, 'Not recorded')` },
            status: { expr: sql`case when ${live} then 'On the road' when tr.status = 'arrived' then 'Arrived' when tr.status = 'cancelled' then 'Cancelled' else initcap(tr.status::text) end` },
            ...timeDims(sql`pt.created_at`),
          },
          time: { col: sql`pt.created_at` },
          periodWhere: (a, z) => sql`pt.created_at >= ${a.toISOString()}::timestamptz and pt.created_at < ${z.toISOString()}::timestamptz`,
        },
      };
    }
    case "landmarks": {
      if (!canManageAdvisories(v)) throw new Error("not_allowed");
      const gs = await stateValues(sql`select distinct state as raw from landmarks`);
      let kind: SQL | null = null, status: SQL | null = null;
      if (f.kind) { const k = f.kind.toLowerCase(); if (!isLandmarkKind(k)) throw new SpecError(`Landmark kind must be one of ${Object.keys(LANDMARK_KINDS).join(", ")}.`); kind = sql`l.kind = ${k}`; filterLabel.push(LANDMARK_KINDS[k].toLowerCase()); }
      if (f.status) { const st = f.status.toLowerCase(); if (!["pending", "approved", "rejected"].includes(st)) throw new SpecError("Review status must be pending, approved or rejected."); status = sql`l.review_status = ${st}`; filterLabel.push(st); }
      return {
        scopeLabel: "on the platform", links: [f.status === "pending" || spec.measure === "pending" ? "/admin/landmarks/review" : "/admin/landmarks"], filterLabel,
        b: {
          from: sql`landmarks l left join ${gs} as g(raw, st, zone) on g.raw = l.state`,
          where: keep(sql`l.active`, regionWhere, kind, status),
          measures: {
            count: { expr: sql`count(*)` }, pending: { expr: sql`count(*) filter (where l.review_status = 'pending')` }, approved: { expr: sql`count(*) filter (where l.review_status = 'approved')` },
            rejected: { expr: sql`count(*) filter (where l.review_status = 'rejected')` }, verified: { expr: sql`count(*) filter (where l.verified)` },
          },
          dims: {
            kind: { expr: sql`l.kind` }, review: { expr: sql`initcap(l.review_status)` },
            source: { expr: sql`case when l.osm_id is not null then 'OpenStreetMap' when l.is_demo then 'Simulated' when l.external_id is not null then 'Registry import' else 'Added by staff' end` },
            state: opDims.state, zone: opDims.zone,
          },
        },
      };
    }
    case "ambulance_jobs": {
      if (!canUseControlRoom(v)) throw new Error("not_allowed");
      const { scopeFor } = await import("@/lib/live");
      const scope = await scopeFor(v);
      const conds: SQL[] = [sql`dp.kind = 'ambulance'`];
      if (!scope.all) {
        const ors: SQL[] = [];
        if (scope.tenantIds.length) ors.push(sql`i.tenant_id in (${list(scope.tenantIds)})`);
        if (scope.incidentIds.length) ors.push(sql`i.id in (${list(scope.incidentIds)})`);
        conds.push(ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`);
      }
      if (f.status) {
        const st = f.status.toLowerCase().replace(/[\s-]+/g, "_");
        if (["open", "active", "ongoing"].includes(st)) conds.push(sql`dp.status in (${list(OPEN_DISPATCH)})`);
        else if ((DISPATCH_STATUSES as readonly string[]).includes(st)) conds.push(sql`dp.status = ${st}`);
        else throw new SpecError(`Ambulance request status must be open or one of ${DISPATCH_STATUSES.join(", ")}.`);
        filterLabel.push(st.replace("_", " "));
      }
      const gs = await stateValues(sql`select distinct base_state as raw from ambulance_providers`);
      return {
        scopeLabel: scope.all ? "across all incidents" : "on incidents you can see", links: ["/control#live-trips"], filterLabel,
        b: {
          from: sql`dispatches dp join incidents i on i.id = dp.incident_id left join ambulance_providers ap on ap.id = dp.provider_id left join ${gs} as g(raw, st, zone) on g.raw = ap.base_state`,
          where: [...conds, ...keep(regionWhere)],
          measures: {
            count: { expr: sql`count(*)` }, open: { expr: sql`count(*) filter (where dp.status in (${list(OPEN_DISPATCH)}))` },
            accepted: { expr: sql`count(*) filter (where dp.accepted_at is not null)` }, declined: { expr: sql`count(*) filter (where dp.status = 'declined')` }, done: { expr: sql`count(*) filter (where dp.status = 'done')` },
            accept_rate: { expr: sql`100.0 * count(*) filter (where dp.accepted_at is not null) / nullif(count(*) filter (where dp.accepted_at is not null or dp.declined_at is not null), 0)`, n: sql`count(*) filter (where dp.accepted_at is not null or dp.declined_at is not null)` },
            avg_accept_min: { expr: sql`avg(extract(epoch from dp.accepted_at - dp.created_at) / 60) filter (where dp.accepted_at is not null)`, n: sql`count(*) filter (where dp.accepted_at is not null)` },
          },
          dims: { provider: { expr: sql`coalesce(ap.org_name, dp.unit)` }, status: { expr: sql`replace(dp.status, '_', ' ')` }, state: opDims.state, zone: opDims.zone, ...timeDims(sql`dp.created_at`) },
          time: { col: sql`dp.created_at` },
          periodWhere: (a, z) => sql`dp.created_at >= ${a.toISOString()}::timestamptz and dp.created_at < ${z.toISOString()}::timestamptz`,
        },
      };
    }
    case "zone_events": {
      const all = seesAllZones(v);
      const ids = all ? null : tenantIdsWith(v, [...OPS_ROLES]);
      const geo = await geoValues(ids);
      let kind: SQL | null = null;
      if (f.kind) { const k = f.kind.toLowerCase().replace(/[\s-]+/g, "_"); if (!["no_go", "restricted", "watch", "custom"].includes(k)) throw new SpecError("Zone type must be no_go, restricted, watch or custom."); kind = sql`e.zone_kind = ${k}`; filterLabel.push(`${k.replace("_", "-")} zones`); }
      return {
        scopeLabel: all ? "across all operators" : ids && ids.length ? operatorScope(ids) : "on platform zones", links: ["/admin/geofences", "/drill/zone_events"], filterLabel,
        b: {
          from: sql`zone_events e join vehicles vh on vh.id = e.vehicle_id left join tenants t on t.id = e.tenant_id left join ${geo} as g(tid, st, zone) on g.tid = t.id`,
          where: keep(zoneEventWhere(v, "e"), regionWhere, opWhere, vehWhere, kind),
          measures: {
            count: { expr: sql`count(*)` },
            enters: { expr: sql`count(*) filter (where e.event = 'enter')` },
            exits: { expr: sql`count(*) filter (where e.event = 'exit')` },
            dwells: { expr: sql`count(*) filter (where e.event = 'dwell')` },
            alarms: { expr: sql`count(*) filter (where e.outcome = 'alarm')` },
            warnings: { expr: sql`count(*) filter (where e.outcome = 'warned')` },
            auto_departures: { expr: sql`count(*) filter (where e.outcome = 'departed')` },
          },
          dims: {
            geofence: { expr: sql`e.zone_name` }, kind: { expr: sql`coalesce(replace(e.zone_kind, '_', '-'), 'Not set')` }, event: { expr: sql`e.event` }, outcome: { expr: sql`replace(e.outcome, '_', ' ')` }, source: { expr: sql`e.zone_type` },
            operator: { expr: sql`coalesce(t.name, 'Platform')`, key: sql`coalesce(t.id::text, '')` }, state: opDims.state, zone: opDims.zone, vehicle: { expr: sql`vh.plate` }, ...timeDims(sql`e.at`),
          },
          time: { col: sql`e.at` },
          periodWhere: (a, z) => sql`e.at >= ${a.toISOString()}::timestamptz and e.at < ${z.toISOString()}::timestamptz`,
        },
      };
    }
    case "ambulance_providers": {
      if (!v.isSuperAdmin) throw new Error("not_allowed");
      const gs = await stateValues(sql`select distinct base_state as raw from ambulance_providers`);
      let status: SQL | null = null, kind: SQL | null = null;
      if (f.status) { const st = f.status.toLowerCase(); if (!["pending", "verified", "rejected", "suspended"].includes(st)) throw new SpecError("Status must be pending, verified, rejected or suspended."); status = sql`ap.status = ${st}`; filterLabel.push(st); }
      if (f.kind) { const k = f.kind.toLowerCase(); if (!["government", "private"].includes(k)) throw new SpecError("Type must be government or private."); kind = sql`ap.provider_type = ${k}`; filterLabel.push(k); }
      return {
        scopeLabel: "on the platform", links: ["/admin/ambulances"], filterLabel,
        b: {
          from: sql`ambulance_providers ap left join ${gs} as g(raw, st, zone) on g.raw = ap.base_state`,
          where: keep(regionWhere, status, kind),
          measures: { count: { expr: sql`count(*)` }, units: { expr: sql`coalesce(sum(ap.units), 0)` }, available: { expr: sql`count(*) filter (where ap.status = 'verified' and ap.available)` } },
          dims: { status: { expr: sql`initcap(ap.status)` }, type: { expr: sql`initcap(ap.provider_type)` }, state: opDims.state, zone: opDims.zone },
        },
      };
    }
  }
}

const where = (xs: SQL[]) => (xs.length ? sql`where ${sql.join(xs, sql` and `)}` : sql``);
const num = (x: unknown) => (x == null ? null : Number(x));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (k: string) => { const [, m, d] = k.split("-"); return `${Number(d)} ${MONTHS[Number(m) - 1]}`; };

/** Missing days/weeks/months inside the period, so a trend shows zero days instead of skipping them. */
function fillBuckets(groups: { key: string; value: number | null; n?: number }[], dim: string, from: Date, to: Date): { key: string; value: number | null; n?: number }[] {
  if (!["day", "week", "month"].includes(dim)) return groups;
  const have = new Map(groups.map((g) => [g.key, g]));
  const keys: string[] = [];
  const d = new Date(`${lagosDate(from)}T00:00:00Z`);
  const end = new Date(`${lagosDate(new Date(to.getTime() - 1))}T00:00:00Z`);
  if (dim === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (dim === "month") d.setUTCDate(1);
  while (d <= end && keys.length < 400) {
    keys.push(dim === "month" ? d.toISOString().slice(0, 7) : d.toISOString().slice(0, 10));
    if (dim === "day") d.setUTCDate(d.getUTCDate() + 1); else if (dim === "week") d.setUTCDate(d.getUTCDate() + 7); else d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return keys.map((k) => have.get(k) ?? { key: k, value: 0, n: 0 });
}

export type MetricsOutcome = { ok: true; data: MetricData; result: MetricResult } | { ok: false; message: string };
export type MetricResult = {
  tool: "query_metrics"; kind: "metric"; title: string; summary: string; total: number; columns: string[]; rows: (string | number)[][];
  rowLinks?: (string | null)[]; link?: { href: string; label: string } | null; spec: MetricSpec; bars?: number[];
};

/** Runs a validated spec for this viewer. Throws "not_allowed" if the viewer may not see that entity. */
export async function runMetrics(v: Viewer, spec: MetricSpec): Promise<MetricsOutcome> {
  if (!ENTITY_ACCESS[spec.entity](v)) throw new Error("not_allowed");
  let built;
  try { built = await build(v, spec); } catch (e) { if (e instanceof SpecError) return { ok: false, message: e.message }; throw e; }
  const { b, scopeLabel, links, filterLabel } = built;
  if (spec.area) {
    const c = areaWhere(spec.entity, spec.area);
    if (!c) return { ok: false, message: `${CATALOG[spec.entity].label} aren't tied to a place on the map, so they can't be limited to this area.` };
    b.where.push(c);
    filterLabel.push(`inside ${spec.area.label}`);
  }
  const def = CATALOG[spec.entity];
  const m = b.measures[spec.measure]!;
  const range = def.timed && spec.period ? metricRange(spec.period) : null;
  const w = [...b.where, ...(range && b.periodWhere ? [b.periodWhere(range.from, range.to)] : [])];
  const nExpr = m.n ?? sql`count(*)`;
  // A named operator becomes the scope of the answer ("for GUO Transport"), using only names already inside the scope.
  let scope = scopeLabel;
  if (spec.filters.operator && spec.entity !== "operators" && spec.entity !== "parks") {
    const names = [...(await db.execute<{ name: string }>(sql`select distinct t.name as name from ${b.from} ${where(b.where)} limit 4`))].map((r) => r.name);
    scope = names.length === 1 ? `for ${names[0]}` : names.length > 1 && names.length <= 3 ? `for ${names.join(", ")}` : `for operators matching “${spec.filters.operator}”`;
    if (!names.length) return { ok: false, message: `No operator matching “${spec.filters.operator}” that your account can see.` };
  }
  const [overallRow] = await db.execute<{ value: unknown; n: unknown }>(sql`select ${m.expr} as value, ${nExpr} as n from ${b.from} ${where(w)}`);
  const overall = num(overallRow?.value), overallN = num(overallRow?.n);

  let groups: MetricGroup[] = [];
  let groupCount = 0;
  const admin = (id: string) => v.isSuperAdmin || v.memberships.some((x) => x.role === "owner_admin" && x.tenantId === id);
  if (spec.groupBy) {
    const dim = b.dims[spec.groupBy]!;
    const isTime = !!def.dims[spec.groupBy]!.time;
    const keyExpr = dim.key ?? dim.expr;
    const rows = await db.execute<{ label: string; key: string; value: unknown; n: unknown }>(sql`select ${dim.expr} as label, ${keyExpr} as key, ${m.expr} as value, ${nExpr} as n from ${b.from} ${where(w)} group by 1, 2 limit 2000`);
    type G = { key: string; label: string; value: number | null; n?: number };
    let g: G[] = [...rows].map((r) => ({ key: String(r.key), label: String(r.label ?? "Not recorded"), value: num(r.value), n: num(r.n) ?? undefined }));
    if (spec.entity === "parks" && spec.groupBy === "state") {
      const merged = new Map<string, G>();
      for (const x of g) { const st = matchState(x.label).value; const k = st ?? x.label; const cur = merged.get(k); merged.set(k, { key: k, label: st ? STATE_LABEL(st) : x.label, value: (cur?.value ?? 0) + (x.value ?? 0) }); }
      g = [...merged.values()];
    }
    if (spec.groupBy === "zone" && spec.entity === "parks") g = g.map((x) => ({ ...x, label: ZONE_CODE[x.label] ?? x.label }));
    if (spec.groupBy === "type" && spec.entity === "incidents") g = g.map((x) => ({ ...x, label: TRIGGER_LABEL[x.label as Trigger] ?? x.label }));
    if (spec.groupBy === "kind" && spec.entity === "landmarks") g = g.map((x) => ({ ...x, label: isLandmarkKind(x.label) ? LANDMARK_KINDS[x.label] : x.label }));
    if ((spec.groupBy === "origin" || spec.groupBy === "destination") && spec.entity === "private_trips") g = g.map((x) => ({ ...x, label: x.label === "Not recorded" ? x.label : STATE_LABEL(x.label) }));
    if (spec.groupBy === "state") g = g.map((x) => ({ ...x, label: x.label === "Not recorded" ? x.label : STATE_LABEL(x.label) }));
    if (isTime) {
      const additive = def.measures[spec.measure]!.additive;
      if (range && additive) g = fillBuckets(g.map((x) => ({ key: x.key, value: x.value, n: x.n })), spec.groupBy, range.from, range.to).map((x) => ({ ...x, label: x.key }));
      g.sort((a, b2) => (spec.groupBy === "hour" || spec.groupBy === "weekday" ? Number(a.key) - Number(b2.key) : a.key.localeCompare(b2.key)));
      g = g.map((x) => ({ ...x, label: spec.groupBy === "day" ? dayLabel(x.key) : spec.groupBy === "week" ? `w/c ${dayLabel(x.key)}` : spec.groupBy === "month" ? `${MONTHS[Number(x.key.slice(5, 7)) - 1]} ${x.key.slice(0, 4)}` : x.label }));
      if (g.length > spec.limit) g = g.slice(-spec.limit);
    } else {
      const dir = spec.order === "asc" ? 1 : -1;
      g.sort((a, b2) => (a.value == null ? 1 : b2.value == null ? -1 : (a.value - b2.value) * dir || a.label.localeCompare(b2.label)));
    }
    groupCount = g.filter((x) => x.value != null).length;
    groups = (isTime ? g : g.slice(0, spec.limit)).map((x) => ({
      label: maskPii(x.label).slice(0, 60), value: x.value, n: x.n,
      link: spec.groupBy === "operator" && "key" in x && admin(String(x.key)) && (allowedPages(v).some((p) => p.href === "/admin/orgs")) ? `/admin/orgs/${x.key}` : null,
    }));
  }

  let previous: number | null | undefined, previousLabel: string | null | undefined;
  if (spec.compare && range && !spec.groupBy && b.periodWhere) {
    const [p] = await db.execute<{ value: unknown }>(sql`select ${m.expr} as value from ${b.from} ${where([...b.where, b.periodWhere(range.prevFrom, range.from)])}`);
    previous = num(p?.value); previousLabel = range.prevLabel;
  }
  const data: MetricData = { spec, scopeLabel: scope, periodLabel: range?.label ?? (def.timed && spec.period === "all" ? "in total (all time)" : null), groups, groupCount, overall, overallN, previous, previousLabel, filterLabel: filterLabel.join(", ") || undefined };
  const table = metricTable(data);
  const link = safeLinks(links.map((href) => ({ href, label: linkLabel(href) })), allowedPages(v), 1)[0] ?? null;
  const summary = maskPii(composeMetricAnswer(data));
  return {
    ok: true, data,
    result: {
      tool: "query_metrics", kind: "metric", title: metricTitle(data), summary, total: spec.groupBy ? groupCount : 1,
      columns: table.columns, rows: table.rows, rowLinks: table.rowLinks, link, spec: (({ area: _a, ...rest }) => rest)(spec), // the area stays on the chat, not on every stored result
      bars: spec.groupBy ? groups.map((g) => g.value ?? 0) : undefined,
    },
  };
}

const LINK_LABEL: Record<string, string> = {
  "/console": "Open Fleet & routes", "/dashboard": "Open the dashboard", "/admin/orgs": "Open Organisations", "/admin/parks": "Open Motor parks",
  "/reports": "Open Reports", "/departures": "Open Departures", "/control/search": "Open Incident search", "/control": "Open the control room", "/finance": "Open Finance",
  "/admin/landmarks": "Open Landmarks", "/admin/landmarks/review": "Open Landmark review", "/admin/ambulances": "Open Ambulance providers",
};
const linkLabel = (href: string) => LINK_LABEL[href.split(/[?#]/)[0]!] ?? "Open";

/** Visible operator names, to spot "how many vehicles does GUO have?" style questions (names only, already scoped). */
export async function operatorMentioned(v: Viewer, q: string): Promise<string | null> {
  const ids = v.isSuperAdmin || isCentral(v) ? null : [...new Set(v.memberships.map((m) => m.tenantId))];
  const rows = await db.execute<{ name: string }>(sql`select name from tenants where type in ('company','fleet','park') ${ids === null ? sql`` : ids.length ? sql`and id in (${list(ids)})` : sql`and false`} limit 500`);
  const t = ` ${q.toLowerCase().replace(/[^a-z0-9&]+/g, " ")} `;
  let best: string | null = null;
  for (const { name } of rows) {
    const full = name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9&]+/g, " ").trim();
    const short = full.split(" ")[0]!;
    const generic = /^(the|safe|central|transport|motors?|express|park|city|national)$/.test(short);
    if (t.includes(` ${full} `) || (!generic && short.length >= 3 && t.includes(` ${short} `))) { if (!best || name.length > best.length) best = name; }
  }
  return best;
}
