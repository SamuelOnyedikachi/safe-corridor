/**
 * Query area: everything inside a drawn area, for the map's Query area tool and the assistant's area context.
 * Every section applies the same access rules and tenant scope as the page that shows that data:
 *  - trips, vehicles, drivers, alerts: the live map / control-room scope (scopeFor: own operators, or agency-granted incidents);
 *  - incidents and ambulance requests: the control-room incident scope;
 *  - passengers: only on trips whose manifest this viewer may open (canViewManifest), names shortened, phone and NIN masked,
 *    and the listing is audited like a directory search;
 *  - private trips: the central room and the super admin only, never a name or phone;
 *  - parks, advisories and approved landmarks: every staff member (they are on the live map already).
 * Nothing here changes data. The geometry becomes SQL only through areaCond (bound parameters).
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { canViewManifest, isCentral, isStaff, tenantIdsWith } from "@/lib/permissions";
import { canUseControlRoom } from "@/lib/nav";
import { scopeFor } from "@/lib/live";
import { activeAdvisories, shapePoints, type Shapes } from "@/lib/advisories";
import { decrypt } from "@/lib/crypto";
import { maskName, maskNin } from "@/lib/directory";
import { maskPhone } from "@/lib/phone";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import { LANDMARK_KINDS, type LandmarkKind } from "@/lib/landmarkKinds";
import { landmarksWhere, nearestLandmarksTo } from "@/lib/landmarkSearch";
import { haversineM, type LngLat } from "@/lib/geo";
import type { Trigger } from "@/lib/rules";
import { areaCond } from "./sql";
import { canSeeZoneHistory, zoneEventWhere } from "@/lib/geofence/access";
import { EVENT_LABEL, OUTCOME_LABEL, OUTCOME_TONE } from "@/lib/geofence/history";
import { drillHref } from "@/lib/drill";
import { areaDescription, pointInArea, type Area, type AreaInput } from "./geometry";

export type Tone = "ok" | "warn" | "alert" | "muted" | "info";
export interface AreaItem { type: "trip" | "incident" | "park" | "landmark" | "advisory" | "private" | "ambulance" | "driver" | "passenger" | "alert" | "departure" | "zone"; id: string; title: string; sub?: string; badge?: { label: string; tone: Tone }; at?: LngLat | null; href?: string | null; tripId?: string | null; distanceM?: number | null; lmKind?: string }
export interface AreaSection { id: string; title: string; icon: string; total: number; items: AreaItem[]; by?: { label: string; n: number }[]; note?: string }
export interface AreaStat { key: string; label: string; value: number; sub?: string; section: string; tone?: Tone }
export interface AreaResult { area: { label: string; size: string; center: LngLat; kind: string; description: string; input: AreaInput }; at: string; stats: AreaStat[]; sections: AreaSection[]; help: AreaItem[]; summary: string; hidden: string[]; /** Set when the result describes a past moment (map replay), ISO. */ asOf?: string }

const OPS_ROLES = ["owner_admin", "control_operator", "park_clerk"] as const;
const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
const fmtTime = (d: Date | string | null) => (d ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(d)) : "–");
const groupBy = <T,>(xs: T[], f: (x: T) => string) => { const m = new Map<string, number>(); for (const x of xs) m.set(f(x), (m.get(f(x)) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n })); };
const plural = (n: number, w: string, ws = `${w}s`) => `${n.toLocaleString("en-NG")} ${n === 1 ? w : ws}`;
const ACTIVE_INC = ["open", "acknowledged", "confirmed"];

type TripRow = { id: string; code: string; status: string; tenant_id: string; lon: number | null; lat: number | null; speed: number | null; last_fix_at: string | null; scheduled_at: string; departed_at: string | null; delayed_until: string | null; dest_park_id: string | null; origin: string; destination: string; plate: string; vkind: string | null; seats: number | null; operator: string; driver: string | null; driver_id: string | null; pax: number; onboard: number };
type IncRow = { id: string; trigger: string; severity: string; status: string; lat: number; lon: number; created_at: string; tenant_id: string; trip_id: string | null; plate: string; operator: string; code: string | null };

/** Trip scope as SQL: every trip, the viewer's operators, or trips with an incident shared with their agency. */
function tripScope(scope: Awaited<ReturnType<typeof scopeFor>>): SQL {
  if (scope.all) return sql`true`;
  const ors: SQL[] = [];
  if (scope.tenantIds.length) ors.push(sql`tr.tenant_id in (${list(scope.tenantIds)})`);
  if (scope.incidentIds.length) ors.push(sql`tr.id in (select i.trip_id from incidents i where i.id in (${list(scope.incidentIds)}) and i.trip_id is not null)`);
  return ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`;
}
function incidentScope(scope: Awaited<ReturnType<typeof scopeFor>>): SQL {
  if (scope.all) return sql`true`;
  const ors: SQL[] = [];
  if (scope.tenantIds.length) ors.push(sql`i.tenant_id in (${list(scope.tenantIds)})`);
  if (scope.incidentIds.length) ors.push(sql`i.id in (${list(scope.incidentIds)})`);
  return ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`;
}

/** Link to the fullest page this viewer may open for a trip. */
function tripHref(v: Viewer, t: { id: string; tenant_id: string }) {
  if (v.isSuperAdmin || v.memberships.some((m) => ["owner_admin", "park_clerk"].includes(m.role) && m.tenantId === t.tenant_id)) return `/park/trips/${t.id}`;
  return `/?v=${t.id}`;
}

export async function queryArea(v: Viewer, area: Area, opts: { ip?: string | null; withPassengers?: boolean } = {}): Promise<AreaResult> {
  if (!isStaff(v)) throw new Error("not_allowed");
  const scope = await scopeFor(v);
  const settings = await getSettings();
  const hidden: string[] = [];
  const sections: AreaSection[] = [];
  const stats: AreaStat[] = [];
  const now = Date.now();
  const control = canUseControlRoom(v);
  const tripVisible = scope.all || scope.tenantIds.length > 0 || scope.incidentIds.length > 0;

  /* ---- Vehicles on the road (boarding at a park in the area, or last position in the area) ---- */
  let trips: TripRow[] = [];
  if (tripVisible) {
    const lon = sql`coalesce(tr.last_lon, pk.lon)`, lat = sql`coalesce(tr.last_lat, pk.lat)`;
    trips = [...await db.execute<TripRow>(sql`
      select tr.id::text, tr.code, tr.status::text, tr.tenant_id::text, ${lon} as lon, ${lat} as lat, tr.last_speed_kph as speed, tr.last_fix_at, tr.scheduled_at, tr.departed_at, tr.delayed_until,
        tr.dest_park_id::text, r.origin, r.destination, vh.plate, vh.kind as vkind, vh.seats, t.name as operator, u.display_name as driver, tr.driver_user_id::text as driver_id,
        (select count(*)::int from passengers p where p.trip_id = tr.id and p.boarding_status <> 'no_show') as pax,
        (select count(*)::int from passengers p where p.trip_id = tr.id and p.boarding_status = 'boarded') as onboard
      from trips tr join routes r on r.id = tr.route_id join vehicles vh on vh.id = tr.vehicle_id join tenants t on t.id = tr.tenant_id
        left join parks pk on pk.id = tr.park_id left join users u on u.id = tr.driver_user_id
      where tr.status in ('boarding','departed') and tr.kind <> 'private' and ${tripScope(scope)} and ${areaCond(area, lon, lat)}
      order by tr.status desc, tr.departed_at desc nulls last limit 300`)];
  } else hidden.push("vehicles");
  const tripIds = trips.map((t) => t.id);

  /* ---- Incidents (open, plus closed in the last 7 days) ---- */
  let incs: IncRow[] = [];
  if (control) {
    incs = [...await db.execute<IncRow>(sql`
      select i.id::text, i.trigger::text, i.severity::text, i.status::text, i.lat, i.lon, i.created_at, i.tenant_id::text, i.trip_id::text, vh.plate, t.name as operator, tr.code
      from incidents i join vehicles vh on vh.id = i.vehicle_id join tenants t on t.id = i.tenant_id left join trips tr on tr.id = i.trip_id
      where i.lat is not null and i.lon is not null and ${incidentScope(scope)} and ${areaCond(area, sql`i.lon`, sql`i.lat`)}
        and (i.status in ('open','acknowledged','confirmed') or i.created_at > now() - interval '7 days')
      order by (i.status in ('open','acknowledged','confirmed')) desc, case i.severity when 'high' then 0 when 'medium' then 1 else 2 end, i.created_at desc limit 200`)];
  } else hidden.push("incidents");
  const openInc = incs.filter((i) => ACTIVE_INC.includes(i.status));
  const incTrip = new Map<string, IncRow>(); for (const i of openInc) if (i.trip_id && !incTrip.has(i.trip_id)) incTrip.set(i.trip_id, i);

  if (tripVisible) {
    const tripState = (t: TripRow) => {
      const inc = incTrip.get(t.id);
      if (inc) return { label: inc.severity === "high" ? "Alarm" : "Incident", tone: "alert" as Tone };
      if (t.status === "boarding") return { label: "Boarding", tone: "info" as Tone };
      if (t.last_fix_at && now - new Date(t.last_fix_at).getTime() > 10 * 60_000) return { label: "Signal lost", tone: "warn" as Tone };
      if (t.delayed_until) return { label: "Delayed", tone: "warn" as Tone };
      return { label: "On the road", tone: "ok" as Tone };
    };
    sections.push({
      id: "vehicles", title: "Vehicles", icon: "bus", total: trips.length,
      by: [...groupBy(trips, (t) => tripState(t).label), ...groupBy(trips, (t) => t.operator).slice(0, 5).map((g) => ({ ...g, label: g.label }))],
      items: trips.map((t) => ({
        type: "trip", id: t.id, tripId: t.id, title: `${t.plate} · ${t.operator}`, sub: `${t.origin} → ${t.destination}${t.driver ? ` · ${t.driver}` : ""}${t.speed != null && t.status === "departed" ? ` · ${Math.round(t.speed)} km/h` : ""} · ${plural(t.pax, "passenger")}`,
        badge: tripState(t), at: t.lon != null && t.lat != null ? [t.lon, t.lat] : null, href: tripHref(v, t),
      })),
    });
    const drivers = trips.filter((t) => t.driver);
    sections.push({
      id: "drivers", title: "Drivers", icon: "user", total: drivers.length,
      items: drivers.map((t) => ({ type: "driver", id: `${t.driver_id}:${t.id}`, tripId: t.id, title: t.driver!, sub: `${t.plate} · ${t.operator} · ${t.status === "boarding" ? "boarding" : "driving"}`, at: t.lon != null && t.lat != null ? [t.lon, t.lat] : null, href: tripHref(v, t) })),
    });
  }

  /* ---- Passengers on those trips: only where the manifest may be opened; masked; audited ---- */
  let paxTotal = 0, paxShown = 0;
  if (tripIds.length) {
    paxTotal = trips.reduce((s, t) => s + t.pax, 0);
    const activeIncTrips = new Set(openInc.map((i) => i.trip_id).filter(Boolean) as string[]);
    // Incidents active on these trips, even outside the incident scope, decide CisTech's "incident_only" manifest access.
    const act = [...await db.execute<{ trip_id: string }>(sql`select distinct trip_id::text from incidents where trip_id in (${list(tripIds)}) and status in ('open','acknowledged','confirmed')`)];
    for (const a of act) activeIncTrips.add(a.trip_id);
    const granted = new Set(scope.all ? [] : (scope.incidentIds.length ? [...await db.execute<{ trip_id: string }>(sql`select distinct trip_id::text from incidents where id in (${list(scope.incidentIds)}) and trip_id is not null`)].map((r) => r.trip_id) : []));
    const destParks = new Map<string, string[]>();
    const dp = trips.filter((t) => t.dest_park_id).map((t) => t.dest_park_id!);
    if (dp.length) for (const r of await db.execute<{ id: string; a: string | null }>(sql`select id::text, authority_tenant_id::text as a from parks where id in (${list([...new Set(dp)])})`)) if (r.a) destParks.set(r.id, [r.a]);
    const open = trips.filter((t) => canViewManifest(v, { tenantId: t.tenant_id, destParkTenantIds: t.dest_park_id ? destParks.get(t.dest_park_id) ?? [] : [] }, { activeIncident: activeIncTrips.has(t.id), agencyGranted: granted.has(t.id), cistechRead: settings.cistechManifestRead }));
    const byTrip = new Map(trips.map((t) => [t.id, t]));
    const items: AreaItem[] = [];
    if (open.length && opts.withPassengers !== false) {
      const rows = [...await db.execute<{ id: string; trip_id: string; seat_no: number; name_enc: string; phone_enc: string | null; nin_enc: string | null; boarding_status: string; verification_level: number }>(sql`
        select p.id::text, p.trip_id::text, p.seat_no, p.name_enc, p.phone_enc, p.nin_enc, p.boarding_status, p.verification_level from passengers p
        where p.trip_id in (${list(open.map((t) => t.id))}) and p.boarding_status <> 'no_show' order by p.trip_id, p.seat_no limit 400`)];
      for (const p of rows) {
        const t = byTrip.get(p.trip_id)!;
        let name = "—", phone = "";
        try { name = maskName(decrypt(p.name_enc)); } catch { /* unreadable */ }
        try { phone = p.phone_enc ? maskPhone(decrypt(p.phone_enc)) : ""; } catch { /* unreadable */ }
        let nin = "";
        try { nin = p.nin_enc ? maskNin(decrypt(p.nin_enc)) : ""; } catch { /* unreadable */ }
        items.push({ type: "passenger", id: p.id, tripId: p.trip_id, title: `${name} · seat ${p.seat_no}`, sub: [t.plate, t.code, phone, nin ? `NIN ${nin}` : "", p.boarding_status.replace(/_/g, " ")].filter(Boolean).join(" · "), at: t.lon != null && t.lat != null ? [t.lon, t.lat] : null, href: `/passengers?id=${p.id}` });
      }
      paxShown = items.length;
      await audit(v.user.id, "directory_search", "passenger", null, `area query: ${area.label.slice(0, 60)} trips=${open.length} n=${paxShown}`, opts.ip ?? null);
    }
    sections.push({ id: "passengers", title: "Passengers", icon: "users", total: paxTotal, items, note: open.length < trips.length ? `${plural(trips.length - open.length, "manifest")} locked for your account; counts only.` : undefined });
  }

  if (control) {
    sections.push({
      id: "incidents", title: "Incidents", icon: "alert", total: incs.length,
      by: groupBy(openInc, (i) => `${i.severity} severity`),
      items: incs.map((i) => ({ type: "incident", id: i.id, tripId: i.trip_id, title: `${TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger} · ${i.plate}`, sub: `${i.operator}${i.code ? ` · ${i.code}` : ""} · ${fmtTime(i.created_at)} · ${i.status.replace("_", " ")}`, badge: { label: ACTIVE_INC.includes(i.status) ? i.severity : "closed", tone: ACTIVE_INC.includes(i.status) ? (i.severity === "high" ? "alert" : "warn") : "muted" }, at: [i.lon, i.lat], href: `/incidents/${i.id}` })),
    });
  }

  /* ---- Movement alerts (stops, slow, fast) on trips in the area ---- */
  if (tripIds.length) {
    const al = [...await db.execute<{ id: string; trip_id: string; kind: string; explanation: string | null; created_at: string }>(sql`select id::text, trip_id::text, kind, explanation, created_at from movement_advisories where cleared_at is null and trip_id in (${list(tripIds)}) order by created_at desc limit 100`)];
    const byTrip = new Map(trips.map((t) => [t.id, t]));
    const word: Record<string, string> = { stop: "Long stop", slow: "Unusually slow", fast: "Unusually fast" };
    const stale = trips.filter((t) => t.status === "departed" && t.last_fix_at && now - new Date(t.last_fix_at).getTime() > 10 * 60_000);
    const items: AreaItem[] = [
      ...stale.map((t) => ({ type: "alert" as const, id: `stale:${t.id}`, tripId: t.id, title: `Signal lost · ${t.plate}`, sub: `${t.operator} · last fix ${fmtTime(t.last_fix_at)}`, badge: { label: "signal", tone: "warn" as Tone }, at: t.lon != null && t.lat != null ? [t.lon, t.lat] as LngLat : null, href: tripHref(v, t) })),
      ...al.map((a) => { const t = byTrip.get(a.trip_id)!; return { type: "alert" as const, id: a.id, tripId: a.trip_id, title: `${word[a.kind] ?? a.kind} · ${t.plate}`, sub: `${t.operator} · since ${fmtTime(a.created_at)}`, badge: { label: a.kind, tone: "warn" as Tone }, at: t.lon != null && t.lat != null ? [t.lon, t.lat] as LngLat : null, href: tripHref(v, t) }; }),
    ];
    sections.push({ id: "alerts", title: "Alerts", icon: "bell", total: items.length, items, by: groupBy(items, (x) => x.title.split(" · ")[0]!) });
  }

  /* ---- Private trips (central room and super admin only; no names or phones) ---- */
  if (v.isSuperAdmin || isCentral(v)) {
    const pv = [...await db.execute<{ id: string; code: string; lon: number; lat: number; origin_state: string | null; dest_state: string | null; overdue: boolean; last_fix_at: string | null }>(sql`
      select tr.id::text, tr.code, tr.last_lon as lon, tr.last_lat as lat, p.origin_state, p.dest_state, (p.overdue_raised_at is not null) as overdue, tr.last_fix_at
      from trips tr join private_trips p on p.trip_id = tr.id
      where tr.kind = 'private' and tr.status = 'departed' and p.ended_at is null and tr.last_lat is not null and ${areaCond(area, sql`tr.last_lon`, sql`tr.last_lat`)} limit 200`)];
    sections.push({ id: "private", title: "Private trips", icon: "car", total: pv.length, items: pv.map((p) => ({ type: "private", id: p.id, tripId: p.id, title: `${p.code} · private car`, sub: `${p.origin_state ?? "–"} → ${p.dest_state ?? "–"} · last fix ${fmtTime(p.last_fix_at)}`, badge: p.overdue ? { label: "overdue", tone: "alert" } : { label: "on the road", tone: "ok" }, at: [p.lon, p.lat], href: "/control#live-trips" })) });
  } else hidden.push("private trips");

  /* ---- Ambulances: verified services based in the area, and crews on a job in it (control rooms) ---- */
  if (control) {
    const amb = [...await db.execute<{ id: string; org_name: string; provider_type: string; units: number; available: boolean; lon: number; lat: number; base_lga: string | null }>(sql`
      select id::text, org_name, provider_type, units, available, base_lon as lon, base_lat as lat, base_lga from ambulance_providers where status = 'verified' and ${areaCond(area, sql`base_lon`, sql`base_lat`)} order by available desc, org_name limit 100`)];
    const jobs = [...await db.execute<{ id: string; incident_id: string; status: string; org: string | null; lon: number; lat: number }>(sql`
      select d.id::text, d.incident_id::text, d.status, ap.org_name as org, d.last_lon as lon, d.last_lat as lat from dispatches d left join ambulance_providers ap on ap.id = d.provider_id
      join incidents i on i.id = d.incident_id
      where d.kind = 'ambulance' and d.status in ('requested','accepted','en_route','on_scene','transporting') and d.last_lat is not null and ${incidentScope(scope)} and ${areaCond(area, sql`d.last_lon`, sql`d.last_lat`)} limit 100`)];
    sections.push({
      id: "ambulances", title: "Ambulances", icon: "ambulance", total: amb.length + jobs.length, by: [{ label: "available", n: amb.filter((a) => a.available).length }, { label: "on a job", n: jobs.length }],
      items: [
        ...jobs.map((j) => ({ type: "ambulance" as const, id: `job:${j.id}`, title: `${j.org ?? "Ambulance"} · on a job`, sub: j.status.replace(/_/g, " "), badge: { label: "job", tone: "warn" as Tone }, at: [j.lon, j.lat] as LngLat, href: `/incidents/${j.incident_id}` })),
        ...amb.map((a) => ({ type: "ambulance" as const, id: a.id, title: a.org_name, sub: `${a.provider_type === "government" ? "Government" : "Private"} · ${plural(a.units, "unit")}${a.base_lga ? ` · ${a.base_lga}` : ""}`, badge: a.available ? { label: "available", tone: "ok" as Tone } : { label: "busy", tone: "muted" as Tone }, at: [a.lon, a.lat] as LngLat, href: v.isSuperAdmin ? "/admin/ambulances" : null })),
      ],
    });
  } else hidden.push("ambulances");

  /* ---- Parks and today's departures from them ---- */
  const parkRows = [...await db.execute<{ id: string; name: string; lon: number; lat: number; state: string | null; lga: string | null; tenant_id: string | null }>(sql`
    select id::text, name, lon, lat, state, lga, tenant_id::text from parks where active and ${areaCond(area, sql`lon`, sql`lat`)} order by name limit 200`)];
  const deptAccess = v.isSuperAdmin || v.memberships.some((m) => ["park_clerk", "owner_admin", "control_operator", "central_operator"].includes(m.role));
  let deps: { id: string; code: string; status: string; scheduled_at: string; park: string; plate: string; operator: string; origin: string; destination: string; tenant_id: string; delayed_until: string | null }[] = [];
  if (parkRows.length && deptAccess) {
    const ids = v.isSuperAdmin || isCentral(v) ? null : tenantIdsWith(v, [...OPS_ROLES]);
    deps = [...await db.execute<typeof deps[number]>(sql`
      select tr.id::text, tr.code, tr.status::text, tr.scheduled_at, pk.name as park, vh.plate, t.name as operator, r.origin, r.destination, tr.tenant_id::text, tr.delayed_until
      from trips tr join parks pk on pk.id = tr.park_id join vehicles vh on vh.id = tr.vehicle_id join tenants t on t.id = tr.tenant_id join routes r on r.id = tr.route_id
      where tr.park_id in (${list(parkRows.map((p) => p.id))}) and tr.kind <> 'private' and tr.status <> 'cancelled'
        and tr.scheduled_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' and tr.scheduled_at < (date_trunc('day', now() at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos'
        ${ids === null ? sql`` : ids.length ? sql`and tr.tenant_id in (${list(ids)})` : sql`and false`}
      order by tr.scheduled_at limit 200`)];
  }
  const depByPark = new Map<string, number>(); for (const d of deps) depByPark.set(d.park, (depByPark.get(d.park) ?? 0) + 1);
  sections.push({ id: "parks", title: "Motor parks", icon: "park", total: parkRows.length, items: parkRows.map((p) => ({ type: "park", id: p.id, title: p.name, sub: [p.lga, p.state, depByPark.get(p.name) ? `${plural(depByPark.get(p.name)!, "departure")} today` : ""].filter(Boolean).join(" · "), at: [p.lon, p.lat], href: null })) });
  if (deptAccess) sections.push({ id: "departures", title: "Departures today", icon: "clock", total: deps.length, by: groupBy(deps, (d) => d.status), items: deps.map((d) => ({ type: "departure", id: d.id, tripId: d.id, title: `${fmtTime(d.scheduled_at)} · ${d.plate}`, sub: `${d.park} → ${d.destination} · ${d.operator}`, badge: { label: d.delayed_until ? "delayed" : d.status, tone: d.delayed_until ? "warn" : d.status === "departed" || d.status === "arrived" ? "ok" : "info" }, href: tripHref(v, d) })) });

  /* ---- Advisories (any shape point or centre inside the area) ---- */
  const advs = (await activeAdvisories()).filter((a) => {
    const pts: LngLat[] = a.shapes ? shapePoints(a.shapes as Shapes) : [];
    return pts.some((p) => pointInArea(area, p));
  });
  sections.push({ id: "advisories", title: "Advisories", icon: "shield", total: advs.length, items: advs.map((a) => ({ type: "advisory", id: a.id, title: a.title, sub: `${a.kind.replace(/_/g, " ")}${a.area ? ` · ${a.area}` : ""}${a.expiresAt ? ` · until ${fmtTime(a.expiresAt)}` : ""}`, at: (a.shapes ? shapePoints(a.shapes as Shapes)[0] : null) ?? null, href: null })) });

  /* ---- Landmarks inside, and the nearest help (police, hospitals) even just outside ---- */
  const lm = await landmarksWhere(areaCond(area, sql`lon`, sql`lat`), area.center, 80);
  sections.push({ id: "landmarks", title: "Landmarks", icon: "pin", total: lm.total, by: Object.entries(lm.byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: LANDMARK_KINDS[k as LandmarkKind] ?? k, n })), items: lm.hits.map((h) => ({ type: "landmark", id: h.id, title: h.name, sub: [h.kindLabel, h.lga, h.state].filter(Boolean).join(" · "), at: h.at, distanceM: h.distanceM, href: null, lmKind: h.kind })) });
  const help: AreaItem[] = [];
  for (const kinds of [["police", "frsc"], ["hospital", "health"]] as LandmarkKind[][]) {
    const [h] = await nearestLandmarksTo(area.center, { kinds, limit: 1, maxKm: 150 });
    if (h) help.push({ type: "landmark", id: h.id, title: h.name, sub: `${h.kindLabel} · ${h.distanceM != null ? (h.distanceM < 1000 ? `${h.distanceM} m` : `${(h.distanceM / 1000).toFixed(1)} km`) : ""} from the centre`, at: h.at, distanceM: h.distanceM, lmKind: h.kind });
  }

  /* ---- Zone events (geofence, advisory, risk zone and park crossings) recorded inside the area, last 24 hours ---- */
  let zoneTotal = 0;
  if (canSeeZoneHistory(v)) {
    const zw = sql`e.at > now() - interval '24 hours' and e.lat is not null and ${zoneEventWhere(v, "e")} and ${areaCond(area, sql`e.lon`, sql`e.lat`)}`;
    const [{ n: zn } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from zone_events e where ${zw}`);
    zoneTotal = Number(zn);
    const zr = [...await db.execute<{ id: string; at: string; event: string; zone_name: string; outcome: string; lon: number; lat: number; plate: string; trip_id: string | null }>(sql`
      select e.id::text, e.at, e.event, e.zone_name, e.outcome, e.lon, e.lat, vh.plate, e.trip_id::text from zone_events e join vehicles vh on vh.id = e.vehicle_id
      where ${zw} order by e.at desc limit 60`)];
    const zTone: Record<string, Tone> = { bad: "alert", warn: "warn", ok: "ok", info: "info", mute: "muted" };
    sections.push({
      id: "zones", title: "Zone events, 24 h", icon: "shield", total: zoneTotal, by: groupBy(zr, (z) => OUTCOME_LABEL[z.outcome] ?? z.outcome),
      items: zr.map((z) => ({ type: "zone" as const, id: `ze:${z.id}`, tripId: z.trip_id, title: `${EVENT_LABEL[z.event] ?? z.event} · ${z.zone_name}`, sub: `${fmtTime(z.at)} · ${z.plate}`, badge: { label: OUTCOME_LABEL[z.outcome] ?? z.outcome, tone: zTone[OUTCOME_TONE[z.outcome] ?? "mute"] ?? "muted" }, at: [z.lon, z.lat] as LngLat, href: z.trip_id ? drillHref("zone_events", { trip: z.trip_id }) : drillHref("zone_events") })),
    });
  } else hidden.push("zone events");

  /* ---- Headline numbers ---- */
  const sec = (id: string) => sections.find((s) => s.id === id);
  const onRoad = trips.filter((t) => t.status === "departed").length, boarding = trips.length - onRoad;
  const high = openInc.filter((i) => i.severity === "high").length;
  if (sec("vehicles")) stats.push({ key: "vehicles", label: "Vehicles", value: trips.length, sub: `${onRoad} on the road · ${boarding} boarding`, section: "vehicles" });
  if (sec("passengers")) stats.push({ key: "passengers", label: "Passengers", value: paxTotal, sub: paxShown ? `${paxShown} listed` : "on these trips", section: "passengers" });
  if (sec("incidents")) stats.push({ key: "incidents", label: "Open incidents", value: openInc.length, sub: high ? `${high} high severity` : openInc.length ? "none high" : `${incs.length} in 7 days`, section: "incidents", tone: high ? "alert" : openInc.length ? "warn" : undefined });
  if (sec("alerts")) stats.push({ key: "alerts", label: "Alerts", value: sec("alerts")!.total, section: "alerts", tone: sec("alerts")!.total ? "warn" : undefined });
  if (sec("departures")) stats.push({ key: "departures", label: "Departures today", value: deps.length, section: "departures" });
  stats.push({ key: "parks", label: "Motor parks", value: parkRows.length, section: "parks" });
  if (sec("private")) stats.push({ key: "private", label: "Private trips", value: sec("private")!.total, section: "private" });
  if (sec("ambulances")) stats.push({ key: "ambulances", label: "Ambulances", value: sec("ambulances")!.total, sub: `${sec("ambulances")!.by?.[0]?.n ?? 0} available`, section: "ambulances" });
  stats.push({ key: "advisories", label: "Advisories", value: advs.length, section: "advisories" });
  if (sec("zones")) stats.push({ key: "zones", label: "Zone events, 24 h", value: zoneTotal, sub: sec("zones")!.by?.slice(0, 2).map((b) => `${b.n} ${b.label.toLowerCase()}`).join(" · ") || undefined, section: "zones", tone: sec("zones")!.items.some((i) => i.badge?.tone === "alert") ? "alert" : undefined });
  stats.push({ key: "landmarks", label: "Landmarks", value: lm.total, sub: (["police", "hospital", "health"] as const).map((k) => lm.byKind[k] ? `${lm.byKind[k]} ${k === "health" ? "health centres" : k === "police" ? "police" : "hospitals"}` : "").filter(Boolean).join(" · ") || undefined, section: "landmarks" });

  const ops = groupBy(trips, (t) => t.operator).slice(0, 3).map((g) => `${g.label} ${g.n}`).join(", ");
  const summary = [
    `Area: ${areaDescription(area)}.`,
    ...stats.map((s) => `${s.label}: ${s.value}${s.sub ? ` (${s.sub})` : ""}.`),
    ops ? `Vehicles by operator: ${ops}.` : "",
    openInc.length ? `Open incidents by type: ${groupBy(openInc, (i) => TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger).map((g) => `${g.label} ${g.n}`).join(", ")}.` : "",
    help.length ? `Nearest help: ${help.map((h) => `${h.title} (${h.sub})`).join("; ")}.` : "",
    hidden.length ? `Not visible to this account: ${hidden.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  return { area: { label: area.label, size: area.size, center: area.center, kind: area.input.kind, description: areaDescription(area), input: area.input }, at: new Date().toISOString(), stats, sections, help, summary, hidden };
}

/** Distance helper for clients that sort by the area centre. */
export const distanceFrom = (a: LngLat, b: LngLat) => Math.round(haversineM(a, b));
