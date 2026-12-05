/**
 * Map replay on the server: one time window of history, scoped exactly like the staff live map.
 *  - Vehicles: trips the viewer may follow live (scope.all, their own operators, or trips with an incident shared with
 *    their agency). Private trips are therefore the central room's and super admin's only; government trips only for the
 *    government group (and the central room / super admin). Out-of-scope trips are left out entirely: the live map only
 *    shows them delayed and approximate, and replay never shows more than that.
 *  - Incidents: the control-room incident scope, for accounts that open the control room.
 *  - Zone events: the zone-history scope (zoneEventWhere); private plates masked unless the viewer sees private trips live;
 *    government trips left out unless in scope.
 *  - Geofences: platform zones plus the viewer's own operators' zones, as they were (geofence_revisions).
 *  - Advisories and risk zones: every staff member; hotspot suggestions: the reviewers.
 * Positions only exist for the retention period, so windows are clamped to it. Nothing here changes data.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { isStaff } from "@/lib/permissions";
import { canUseControlRoom } from "@/lib/nav";
import { scopeFor } from "@/lib/live";
import { getSettings } from "@/lib/settings";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { ADVISORY_KINDS, isAdvisoryKind } from "@/lib/advisories";
import { ZONE_KIND_COLOR, isZoneKind, windowLabel } from "@/lib/geofence/core";
import { canSeeZoneHistory, zoneEventWhere } from "@/lib/geofence/access";
import { canSeeHotspots } from "@/lib/area/overlays";
import type { LngLat } from "@/lib/geo";
import { clampWindow, downsample, type ReplayChunk, type ReplayIncident, type ReplayOverlay, type ReplayPoint, type ReplayTrack, type ReplayZone, type ReplayZoneEvent } from "./core";

type Scope = Awaited<ReturnType<typeof scopeFor>>;
export type BBox = [number, number, number, number];
export interface ReplayQuery { from: number; to: number; bbox?: BBox | null; geofenceId?: string | null }

const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
const ms = (d: unknown): number | null => (d == null ? null : new Date(d as string).getTime());
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
/** At most this many fixes in one chunk; tracks are thinned further if a window is very busy. */
const MAX_POINTS = 120_000;
const RISK_COLOR: Record<string, string> = { high: "#E5484D", medium: "#F59E3B", low: "#F5C84B" };
const UUID = /^[0-9a-f-]{36}$/i;

/** Who may replay: staff who follow at least some trips live. The public map has no replay. */
export async function replayAccess(v: Viewer | null): Promise<{ ok: true; scope: Scope } | { ok: false; status: number; error: string }> {
  if (!v || !isStaff(v)) return { ok: false, status: 401, error: "Sign in with a staff account to replay the map." };
  const scope = await scopeFor(v);
  if (!scope.all && !scope.tenantIds.length && !scope.incidentIds.length) return { ok: false, status: 403, error: "Your account does not follow any trips live, so there is nothing to replay." };
  return { ok: true, scope };
}

/** Trips the viewer may follow live, as SQL on alias tr (same rule as the live map's canLive). */
export function tripLiveScope(scope: Scope, alias = "tr"): SQL {
  if (scope.all) return sql`true`;
  const a = sql.raw(alias);
  const ors: SQL[] = [];
  if (scope.tenantIds.length) ors.push(sql`${a}.tenant_id in (${list(scope.tenantIds)})`);
  if (scope.incidentIds.length) ors.push(sql`${a}.id in (select ig.trip_id from incidents ig where ig.id in (${list(scope.incidentIds)}) and ig.trip_id is not null)`);
  return ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`;
}
function incidentScope(scope: Scope): SQL {
  if (scope.all) return sql`true`;
  const ors: SQL[] = [];
  if (scope.tenantIds.length) ors.push(sql`i.tenant_id in (${list(scope.tenantIds)})`);
  if (scope.incidentIds.length) ors.push(sql`i.id in (${list(scope.incidentIds)})`);
  return ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`;
}
const geofenceScope = (scope: Scope): SQL => (scope.all ? sql`true` : scope.tenantIds.length ? sql`(r.tenant_id is null or r.tenant_id in (${list(scope.tenantIds)}))` : sql`r.tenant_id is null`);

/** The geofence's bounding box at a time (any revision overlapping the window), padded by `padKm`, if the viewer may see it. */
export async function geofenceBox(v: Viewer, scope: Scope, id: string, from: number, to: number, padKm = 12): Promise<{ bbox: BBox; name: string } | null> {
  void v;
  if (!UUID.test(id)) return null;
  const [g] = await db.execute<{ bbox: [number, number, number, number]; name: string }>(sql`
    select r.snapshot->'bbox' as bbox, r.snapshot->>'name' as name from geofence_revisions r
    where r.geofence_id = ${id}::uuid and ${geofenceScope(scope)} and r.valid_from < ${new Date(to).toISOString()} and (r.valid_to is null or r.valid_to > ${new Date(from).toISOString()})
    order by r.rev desc limit 1`);
  if (!g?.bbox) return null;
  const [x0, y0, x1, y1] = g.bbox;
  const dy = padKm / 111, dx = padKm / (111 * Math.cos((((y0 + y1) / 2) * Math.PI) / 180));
  return { bbox: [x0 - dx, y0 - dy, x1 + dx, y1 + dy], name: g.name };
}

export function parseBBox(s: string | null | undefined): BBox | null {
  if (!s) return null;
  const n = s.split(",").map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isFinite(x))) return null;
  const [a, b, c, d] = n;
  if (c <= a || d <= b || a < -180 || c > 180 || b < -90 || d > 90) return null;
  return [a, b, c, d];
}

/** One replay chunk. `q.from`/`q.to` are clamped to the retention period and MAX_WINDOW_MS. */
export async function replayChunk(v: Viewer, q: ReplayQuery, now = Date.now()): Promise<{ ok: true; chunk: ReplayChunk; label?: string } | { ok: false; status: number; error: string }> {
  const acc = await replayAccess(v);
  if (!acc.ok) return acc;
  const { scope } = acc;
  const settings = await getSettings();
  const w = clampWindow(q.from, q.to, { now, retentionDays: settings.retentionDays });
  if (!w) return { ok: false, status: 400, error: `Replay covers the last ${settings.retentionDays} days up to now. Pick a time in that range.` };
  const fromIso = new Date(w.from).toISOString(), toIso = new Date(w.to).toISOString();
  let bbox = q.bbox ?? null, label: string | undefined;
  if (q.geofenceId) {
    const g = await geofenceBox(v, scope, q.geofenceId, w.from, w.to);
    if (!g) return { ok: false, status: 404, error: "That zone was not found, or you can't see it." };
    bbox = g.bbox; label = g.name;
  }
  const inBox = (lon: SQL, lat: SQL) => (bbox ? sql`${lon} between ${bbox[0]} and ${bbox[2]} and ${lat} between ${bbox[1]} and ${bbox[3]}` : sql`true`);

  /* ---- Tracks: fixes of live-visible trips, from 15 minutes before the window (so playback can start mid-gap) ---- */
  const lead = new Date(w.from - 15 * 60_000).toISOString();
  const span = w.to - w.from;
  const stepMs = span > 3 * 3_600_000 ? 30_000 : 15_000;
  const tripRows = [...await db.execute<{ trip_id: string; vehicle_id: string; tenant_id: string; code: string; plate: string; operator: string; vkind: string | null; origin: string; destination: string; priv: boolean; gov: boolean }>(sql`
    select tr.id::text as trip_id, tr.vehicle_id::text, tr.tenant_id::text, tr.code, vh.plate, t.name as operator, vh.kind as vkind, r.origin, r.destination,
      (tr.kind = 'private') as priv, (t.group_kind = 'government') as gov
    from trips tr join vehicles vh on vh.id = tr.vehicle_id join tenants t on t.id = tr.tenant_id join routes r on r.id = tr.route_id
    where ${tripLiveScope(scope)} and tr.status <> 'cancelled'
      and coalesce(tr.departed_at, tr.scheduled_at) < ${toIso}::timestamptz and (tr.arrived_at is null or tr.arrived_at > ${lead}::timestamptz)
      and exists (select 1 from positions p where p.trip_id = tr.id and p.at >= ${lead}::timestamptz and p.at < ${toIso}::timestamptz and ${inBox(sql`p.lon`, sql`p.lat`)})
    limit 1500`)];
  const tracks: ReplayTrack[] = [];
  let truncated = false;
  if (tripRows.length) {
    const ids = tripRows.map((t) => t.trip_id);
    const bucket = sql.raw(String(Math.max(1000, Math.round(stepMs)))); // a literal, so DISTINCT ON and ORDER BY match
    const pts = [...await db.execute<{ trip_id: string; at: string; lon: number; lat: number; speed: number | null; heading: number | null }>(sql`
      select distinct on (p.trip_id, floor(extract(epoch from p.at) * 1000 / ${bucket}))
        p.trip_id::text, p.at, p.lon, p.lat, p.speed_kph as speed, p.heading
      from positions p where p.trip_id in (${list(ids)}) and p.at >= ${lead}::timestamptz and p.at < ${toIso}::timestamptz
      order by p.trip_id, floor(extract(epoch from p.at) * 1000 / ${bucket}), p.at desc
      limit ${MAX_POINTS + 1}`)];
    if (pts.length > MAX_POINTS) truncated = true;
    const byTrip = new Map<string, ReplayPoint[]>();
    for (const p of pts.slice(0, MAX_POINTS)) {
      const a = byTrip.get(p.trip_id) ?? [];
      a.push([new Date(p.at).getTime(), r5(p.lon), r5(p.lat), p.speed == null ? null : Math.round(p.speed), p.heading == null ? null : Math.round(p.heading)]);
      byTrip.set(p.trip_id, a);
    }
    const ev = [...await db.execute<{ trip_id: string; at: string; to_status: string }>(sql`
      select e.trip_id::text, e.at, e.to_status from trip_events e where e.trip_id in (${list(ids)}) and e.at < ${toIso}::timestamptz order by e.trip_id, e.at`)];
    const stBy = new Map<string, [number, string][]>();
    for (const e of ev) { const a = stBy.get(e.trip_id) ?? []; a.push([new Date(e.at).getTime(), e.to_status]); stBy.set(e.trip_id, a); }
    for (const t of tripRows) {
      const p = (byTrip.get(t.trip_id) ?? []).sort((a, b) => a[0] - b[0]);
      if (!p.length) continue;
      // Only the change in force at the window start, plus the changes inside it.
      const all = stBy.get(t.trip_id) ?? [];
      const before = all.filter((s) => s[0] <= w.from), inside = all.filter((s) => s[0] > w.from);
      tracks.push({
        key: `${t.vehicle_id}:${t.trip_id}`, vehicleId: t.vehicle_id, tripId: t.trip_id, tenantId: t.tenant_id, code: t.code, plate: t.plate, operator: t.operator, kind: t.vkind,
        origin: t.origin, destination: t.destination, private: !!t.priv, gov: !!t.gov, pts: downsample(p, stepMs), status: [...before.slice(-1), ...inside],
      });
    }
  }

  /* ---- Incidents raised before the window end and not closed before its start ---- */
  let incidents: ReplayIncident[] = [];
  if (canUseControlRoom(v)) {
    const rows = [...await db.execute<{ id: string; created_at: string; lon: number; lat: number; trigger: string; severity: string; ack_at: string | null; confirmed_at: string | null; closed_at: string | null; status: string; trip_id: string | null; code: string | null; plate: string; operator: string; priv: boolean | null; gov: boolean }>(sql`
      select i.id::text, i.created_at, i.lon, i.lat, i.trigger::text, i.severity::text, i.ack_at, i.confirmed_at, i.closed_at, i.status::text, i.trip_id::text, tr.code, vh.plate, t.name as operator,
        (tr.kind = 'private') as priv, (t.group_kind = 'government') as gov
      from incidents i join vehicles vh on vh.id = i.vehicle_id join tenants t on t.id = i.tenant_id left join trips tr on tr.id = i.trip_id
      where i.lat is not null and i.lon is not null and ${incidentScope(scope)} and ${inBox(sql`i.lon`, sql`i.lat`)}
        and i.created_at < ${toIso}::timestamptz and (i.closed_at is null or i.closed_at > ${fromIso}::timestamptz)
        and not (i.closed_at is null and i.status in ('closed','false_alarm') and i.created_at < ${fromIso}::timestamptz)
      order by i.created_at limit 500`)];
    incidents = rows.map((i) => ({
      id: i.id, at: ms(i.created_at)!, lon: r5(i.lon), lat: r5(i.lat), trigger: i.trigger, label: TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger, severity: i.severity,
      ackAt: ms(i.ack_at), confirmedAt: ms(i.confirmed_at), closedAt: ms(i.closed_at), status: i.status, tripId: i.trip_id, code: i.code,
      plate: i.priv && !scope.all ? "Private trip" : i.plate, operator: i.operator,
    }));
  }

  /* ---- Zone events inside the window ---- */
  let zoneEvents: ReplayZoneEvent[] = [];
  if (canSeeZoneHistory(v)) {
    const rows = [...await db.execute<{ id: string; at: string; lon: number; lat: number; zone_type: string; zone_name: string; geofence_id: string | null; event: string; outcome: string; trip_id: string | null; plate: string; code: string | null; priv: boolean | null }>(sql`
      select e.id::text, e.at, e.lon, e.lat, e.zone_type, e.zone_name, e.geofence_id::text, e.event, e.outcome, e.trip_id::text, vh.plate, tr.code, (tr.kind = 'private') as priv
      from zone_events e join vehicles vh on vh.id = e.vehicle_id join tenants t on t.id = e.tenant_id left join trips tr on tr.id = e.trip_id
      where e.at >= ${fromIso}::timestamptz and e.at < ${toIso}::timestamptz and e.lat is not null and ${zoneEventWhere(v, "e")} and ${inBox(sql`e.lon`, sql`e.lat`)}
        and (t.group_kind <> 'government' or ${tr2(scope)})
      order by e.at limit 2000`)];
    zoneEvents = rows.map((e) => ({
      id: e.id, at: ms(e.at)!, lon: r5(e.lon), lat: r5(e.lat), zoneType: e.zone_type, zone: e.zone_name, geofenceId: e.geofence_id, event: e.event, outcome: e.outcome,
      tripId: e.priv && !scope.all ? null : e.trip_id, plate: e.priv && !scope.all ? "Private trip" : e.plate, code: e.priv && !scope.all ? null : e.code, private: !!e.priv,
    }));
  }

  /* ---- Geofences as they were (every revision overlapping the window) ---- */
  const zoneRows = [...await db.execute<{ geofence_id: string; rev: number; valid_from: string; valid_to: string | null; s: Record<string, unknown>; tenant_id: string | null }>(sql`
    select r.geofence_id::text, r.rev, r.valid_from, r.valid_to, r.snapshot as s, r.tenant_id::text from geofence_revisions r
    where ${geofenceScope(scope)} and r.valid_from < ${toIso}::timestamptz and (r.valid_to is null or r.valid_to > ${fromIso}::timestamptz)
      and coalesce((r.snapshot->>'active')::boolean, true)
      ${bbox ? sql`and (r.snapshot->'bbox'->>0)::float8 <= ${bbox[2]} and (r.snapshot->'bbox'->>2)::float8 >= ${bbox[0]} and (r.snapshot->'bbox'->>1)::float8 <= ${bbox[3]} and (r.snapshot->'bbox'->>3)::float8 >= ${bbox[1]}` : sql``}
    order by r.geofence_id, r.rev limit 1000`)];
  const zones: ReplayZone[] = zoneRows.map((z) => {
    const s = z.s;
    const kind = String(s.kind ?? "custom");
    const k = isZoneKind(kind) ? kind : "custom";
    const ring = ((s.ring as LngLat[]) ?? []).map((p) => [r5(p[0]), r5(p[1])] as LngLat);
    return {
      id: z.geofence_id, rev: Number(z.rev), name: String(s.name ?? "Zone"), kind: k, color: ZONE_KIND_COLOR[k], severity: String(s.severity ?? "medium"),
      hours: windowLabel({ activeFromMin: (s.active_from_min as number | null) ?? null, activeToMin: (s.active_to_min as number | null) ?? null }),
      from: ms(z.valid_from)!, to: ms(z.valid_to), ring: thin(ring, 400), center: [Number(s.center_lon), Number(s.center_lat)], tenantId: z.tenant_id,
    };
  });

  /* ---- Advisories, risk zones and hotspot suggestions that were in force during the window ---- */
  const overlays: ReplayOverlay[] = [];
  const advs = [...await db.execute<{ id: string; title: string; kind: string; severity: string; shapes: GeoJSON.FeatureCollection; starts_at: string; created_at: string; expires_at: string | null; ended_at: string | null; center_lon: number; center_lat: number }>(sql`
    select a.id::text, a.title, a.kind, a.severity::text, a.shapes, a.starts_at, a.created_at, a.expires_at, a.ended_at, a.center_lon, a.center_lat from advisories a
    where greatest(a.starts_at, a.created_at) < ${toIso}::timestamptz
      and coalesce(least(a.ended_at, a.expires_at), a.ended_at, a.expires_at, 'infinity'::timestamptz) > ${fromIso}::timestamptz
      and (a.active or a.ended_at is not null) and ${inBox(sql`a.center_lon`, sql`a.center_lat`)}
    order by a.starts_at limit 300`)];
  for (const a of advs) {
    const color = isAdvisoryKind(a.kind) ? ADVISORY_KINDS[a.kind].color : "#A78BFA";
    const ends = [ms(a.ended_at), ms(a.expires_at)].filter((x): x is number => x != null);
    overlays.push({ id: a.id, type: "advisory", name: a.title, color, severity: a.severity, from: Math.max(ms(a.starts_at)!, ms(a.created_at)!), to: ends.length ? Math.min(...ends) : null, features: (a.shapes?.features ?? []) as GeoJSON.Feature[] });
  }
  const risk = [...await db.execute<{ id: string; name: string; severity: string; polygon: LngLat[]; created_at: string; ended_at: string | null }>(sql`
    select c.id::text, c.name, c.severity::text, c.polygon, c.created_at, c.ended_at from risk_corridors c
    where c.created_at < ${toIso}::timestamptz and (c.ended_at is null or c.ended_at > ${fromIso}::timestamptz) and (c.active or c.ended_at is not null) limit 200`)];
  for (const c of risk) overlays.push({ id: c.id, type: "risk_zone", name: c.name, color: RISK_COLOR[c.severity] ?? "#F59E3B", severity: c.severity, from: ms(c.created_at)!, to: ms(c.ended_at), features: [polyFeature(c.polygon)] });
  if (canSeeHotspots(v)) {
    const hs = [...await db.execute<{ id: string; name: string; polygon: LngLat[]; created_at: string; decided_at: string | null; status: string }>(sql`
      select h.id::text, h.name, h.polygon, h.created_at, h.decided_at, h.status from hotspot_suggestions h
      where h.created_at < ${toIso}::timestamptz and (h.decided_at is null or h.decided_at > ${fromIso}::timestamptz) limit 100`)];
    for (const h of hs) overlays.push({ id: h.id, type: "hotspot", name: h.name, color: "#FF8A4C", severity: "medium", from: ms(h.created_at)!, to: h.status === "suggested" ? null : ms(h.decided_at), features: [polyFeature(h.polygon)] });
  }

  const chunk: ReplayChunk = { from: w.from, to: w.to, tracks, incidents, zoneEvents, zones, overlays };
  if (w.from <= w.retentionFrom + 60_000) chunk.retentionFrom = w.retentionFrom;
  if (truncated) chunk.truncated = true;
  return { ok: true, chunk, label };
}

/** Government trips in zone events: only for viewers who follow that group live. */
function tr2(scope: Scope): SQL {
  if (scope.all) return sql`true`;
  return scope.tenantIds.length ? sql`e.tenant_id in (${list(scope.tenantIds)})` : sql`false`;
}
function polyFeature(ring: LngLat[]): GeoJSON.Feature {
  const r = (ring ?? []).map((p) => [r5(p[0]), r5(p[1])]);
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]);
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [r] }, properties: {} };
}
function thin(ring: LngLat[], max: number): LngLat[] {
  if (ring.length <= max) return ring;
  const step = ring.length / max;
  const out: LngLat[] = [];
  for (let i = 0; i < ring.length; i += step) out.push(ring[Math.floor(i)]);
  return out;
}
