import { db, schema } from "@/db";
import { touchWatch } from "@/lib/watch";
import { routePaths } from "@/lib/routePaths";
import { frscCorridor, routeCorridor } from "./frsc/corridors";
import { activeAdvisories, ADVISORY_KINDS, type AdvisoryKind } from "./advisories";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Viewer } from "./auth";
import { agencyIds, isCentral, tenantIdsWith, OPERATOR_ROLES } from "./permissions";
import { TRIGGER_LABEL } from "./incidents";
import type { Trigger } from "./rules";
import { nearestTown } from "./towns";
import { proximityFor } from "./proximity";

export type Scope = { all: true } | { all: false; tenantIds: string[]; incidentIds: string[] };

export async function scopeFor(v: Viewer): Promise<Scope> {
  if (v.isSuperAdmin || isCentral(v)) return { all: true };
  const tenantIds = tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]);
  const ag = agencyIds(v);
  let incidentIds: string[] = [];
  if (ag.length) {
    const g = await db.select({ id: schema.agencyGrants.incidentId }).from(schema.agencyGrants)
      .where(and(inArray(schema.agencyGrants.agencyTenantId, ag), gt(schema.agencyGrants.expiresAt, new Date())));
    incidentIds = g.map((x) => x.id);
  }
  return { all: false, tenantIds, incidentIds };
}

const ACTIVE = ["open", "acknowledged", "confirmed"] as const;

async function computeLive(v: Viewer, scope: Scope) {
  const incWhere = [inArray(schema.incidents.status, [...ACTIVE])];
  if (!scope.all) {
    const ors = [];
    if (scope.tenantIds.length) ors.push(inArray(schema.incidents.tenantId, scope.tenantIds));
    if (scope.incidentIds.length) ors.push(inArray(schema.incidents.id, scope.incidentIds));
    if (!ors.length) ors.push(sql`false`);
    incWhere.push(ors.length === 1 ? ors[0] : sql`(${sql.join(ors, sql` or `)})`);
  }
  const incidents = await db.select({ i: schema.incidents, plate: schema.vehicles.plate, tenant: schema.tenants.name, tripCode: schema.trips.code })
    .from(schema.incidents).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.incidents.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.incidents.tenantId)).leftJoin(schema.trips, eq(schema.trips.id, schema.incidents.tripId))
    .where(and(...incWhere)).orderBy(desc(schema.incidents.createdAt)).limit(100);

  const tripWhere = [inArray(schema.trips.status, ["boarding", "departed"])];
  if (!scope.all) {
    const tripIds = incidents.map((x) => x.i.tripId).filter(Boolean) as string[];
    const ors = [];
    if (scope.tenantIds.length) ors.push(inArray(schema.trips.tenantId, scope.tenantIds));
    if (tripIds.length) ors.push(inArray(schema.trips.id, tripIds));
    if (!ors.length) ors.push(sql`false`);
    tripWhere.push(ors.length === 1 ? ors[0] : sql`(${sql.join(ors, sql` or `)})`);
  }
  // Route geometry is big and rarely changes: it comes from a short in-memory cache, not from the database on every snapshot.
  const routeCols = { id: schema.routes.id, name: schema.routes.name, origin: schema.routes.origin, destination: schema.routes.destination, bufferM: schema.routes.bufferM, expectedMinutes: schema.routes.expectedMinutes };
  const trips = await db.select({ t: schema.trips, plate: schema.vehicles.plate, vehicleKind: schema.vehicles.kind, tenant: schema.tenants.name, route: routeCols })
    .from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .where(and(...tripWhere)).orderBy(schema.trips.scheduledAt).limit(500);

  const routePath = await routePaths(trips.map((x) => x.route.id));
  const counts = trips.length ? await db.select({ tripId: schema.passengers.tripId, n: sql<number>`count(*)::int` }).from(schema.passengers)
    .where(inArray(schema.passengers.tripId, trips.map((x) => x.t.id))).groupBy(schema.passengers.tripId) : [];
  const paxBy = new Map(counts.map((c) => [c.tripId, c.n]));
  const incByTrip = new Map<string, string>();
  for (const x of incidents) if (x.i.tripId) incByTrip.set(x.i.tripId, x.i.severity === "high" ? "alert" : incByTrip.get(x.i.tripId) ?? "warn");

  const corridors = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.active, true));
  const advisories = await activeAdvisories();
  const parks = await db.select({ id: schema.parks.id, name: schema.parks.name, lon: schema.parks.lon, lat: schema.parks.lat, zone: schema.parks.zone, state: schema.parks.state }).from(schema.parks).where(eq(schema.parks.active, true)).limit(500);
  const driverWhere = [eq(schema.users.status, "active")];
  if (!scope.all) {
    if (scope.tenantIds.length) driverWhere.push(inArray(schema.drivers.tenantId, scope.tenantIds));
    else driverWhere.push(sql`false`);
  }
  const drivers = await db.select({ id: schema.users.id, name: schema.users.displayName, tenantId: schema.drivers.tenantId })
    .from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId))
    .where(and(...driverWhere)).limit(400);
  const now = Date.now();
  const msgWhere = scope.all ? undefined : (scope.tenantIds.length ? inArray(schema.messages.tenantId, scope.tenantIds) : sql`false`);
  const recentMessages = await db.select({ id: schema.messages.id, body: schema.messages.body, scope: schema.messages.scope, createdAt: schema.messages.createdAt, readAt: schema.messages.readAt, fromUserId: schema.messages.fromUserId, toUserId: schema.messages.toUserId, tripId: schema.messages.tripId, tenantId: schema.messages.tenantId }).from(schema.messages)
    .where(msgWhere).orderBy(desc(schema.messages.createdAt)).limit(20);
  // Nearby vehicles warned by proximity alerts: control rooms only (operator, central, super admin), never the public map or agencies.
  const opView = scope.all || scope.tenantIds.length > 0;
  const nearby = opView ? await proximityFor(incidents.filter((x) => scope.all || scope.tenantIds.includes(x.i.tenantId)).map((x) => x.i.id)).catch(() => []) : [];
  const warned = new Set(nearby.map((n) => n.tripId));
  const cabIds = trips.filter(({ t }) => t.kind === "cab").map(({ t }) => t.id);
  const rideBy = cabIds.length ? await import("./rides").then((m) => m.rideStatusByTrip(cabIds)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const zoneActivity = opView ? await recentZoneActivity(v) : [];
  const ai = await liveAi(v, opView, trips.map((x) => ({ id: x.t.id, routeId: x.route.id, status: x.t.status, departedAt: x.t.departedAt, progress: x.t.progress, expectedMinutes: x.route.expectedMinutes })));
  return {
    ai,
    zoneActivity,
    at: new Date().toISOString(),
    nearby,
    trips: trips.map(({ t, plate, vehicleKind, tenant, route }) => {
      const stale = t.lastFixAt ? now - t.lastFixAt.getTime() > 10 * 60_000 : true;
      const state = incByTrip.get(t.id) ?? (t.status === "departed" && stale ? "stale" : (t.offRouteM ?? 0) > route.bufferM ? "warn" : "ok");
      const pos = t.lastLat != null && t.lastLon != null ? ([t.lastLon, t.lastLat] as [number, number]) : null;
      return {
        id: t.id, code: t.code, status: t.status, plate, vehicleKind, operator: t.kind === "private" ? tenant || "Private trips" : tenant, private: t.kind === "private", cab: t.kind === "cab", rideStatus: rideBy.get(t.id) ?? null, frsc: t.convoyId ? null : routeFrsc(route.id, (routePath.get(route.id) ?? []) as [number, number][]), tenantId: t.tenantId, routeId: route.id, route: route.name, origin: route.origin, destination: route.destination,
        routeVer: routeVer(routePath.get(route.id)), lat: t.lastLat, lon: t.lastLon, heading: t.lastHeading, speed: t.lastSpeedKph, lastFixAt: t.lastFixAt?.toISOString() ?? null,
        progress: t.progress, offRouteM: t.offRouteM, passengers: paxBy.get(t.id) ?? 0, state, near: pos ? nearestTown(pos).name : route.origin,
        departedAt: t.departedAt?.toISOString() ?? null, expectedMinutes: route.expectedMinutes, driverUserId: t.driverUserId, warned: warned.has(t.id),
      };
    }),
    incidents: incidents.map(({ i, plate, tenant, tripCode }) => ({
      id: i.id, trigger: i.trigger, label: TRIGGER_LABEL[i.trigger as Trigger], severity: i.severity, status: i.status, silent: i.silent,
      owningRoom: i.owningRoom, escalationLevel: i.escalationLevel, ackDeadline: i.ackDeadline.toISOString(), createdAt: i.createdAt.toISOString(),
      plate, operator: tenant, tripCode, tripId: i.tripId, lat: i.lat, lon: i.lon, frsc: frscShort(i.frscCorridor),
    })),
    corridors: corridors.map((c) => ({ id: c.id, name: c.name, severity: c.severity, polygon: c.polygon })),
    advisories: advisories.map((a) => ({ id: a.id, kind: a.kind, title: a.title, severity: a.severity, area: a.area, color: (ADVISORY_KINDS[a.kind as AdvisoryKind] ?? ADVISORY_KINDS.other).color, shapes: a.shapes, expiresAt: a.expiresAt?.toISOString() ?? null })),
    parks,
    drivers,
    messages: recentMessages.map((m) => ({ id: m.id, body: m.body, scope: m.scope, at: m.createdAt.toISOString(), read: !!m.readAt, fromUserId: m.fromUserId, toUserId: m.toUserId, tripId: m.tripId, tenantId: m.tenantId })),
  };
}
type Lean = Awaited<ReturnType<typeof computeLive>>;
/** What the Control room works with: the shared snapshot plus each trip's route line (filled in from the route cache). */
export type LiveSnapshot = Omit<Lean, "trips"> & { trips: (Lean["trips"][number] & { path: [number, number][] })[] };

/** Cheap fingerprint of a route line, so a client re-fetches a line only when it really changed. */
function routeVer(path: [number, number][] | undefined): string {
  if (!path || !path.length) return "0";
  const a = path[0], b = path[path.length - 1];
  return `${path.length}:${a[0]},${a[1]}:${b[0]},${b[1]}`;
}

/**
 * One snapshot per visibility scope. Everything liveSnapshot reads depends only on the viewer's scope (all, or the operator
 * tenants and agency incident grants), the zones they may see, whether they are a corridor admin, and the AI report count
 * (itself scope-based). The key holds all of those, so two viewers share a result only when their results are identical,
 * and a viewer never receives data from a different scope. Entries live LIVE_TTL_MS, concurrent builds are single-flight, and
 * any live event drops them (invalidateLive) so a new incident is never served from a stale copy.
 */
const LIVE_TTL_MS = 1500;
type Frame = { at: number; json: string; routes: [string, string][]; snap: Lean };
const frames = new Map<string, { at: number; p: Promise<Frame> }>();
export const liveStats = { builds: 0, hits: 0 };

export function invalidateLive() { frames.clear(); }

async function snapshotKey(v: Viewer, scope: Scope): Promise<string> {
  const { zoneTenantIds, seesAllZones } = await import("./geofence/access");
  const { isCorridorAdmin } = await import("./permissions");
  const s = scope.all ? { a: 1 } : { a: 0, t: [...scope.tenantIds].sort(), i: [...scope.incidentIds].sort() };
  return JSON.stringify({ s, zt: [...tenantIdsWith(v, ["owner_admin", "control_operator", "park_clerk"])].sort(), zm: zoneTenantIds(v).length > 0, all: seesAllZones(v), ca: isCorridorAdmin(v) });
}

/** The shared frame for this viewer's scope: the snapshot (no route lines), its JSON message, and the routes it refers to. */
export async function liveFrame(v: Viewer): Promise<Frame> {
  touchWatch();
  const scope = await scopeFor(v);
  const key = await snapshotKey(v, scope);
  const now = Date.now();
  const hit = frames.get(key);
  if (hit && now - hit.at < LIVE_TTL_MS) { liveStats.hits++; return hit.p; }
  liveStats.builds++;
  const p = computeLive(v, scope).then((snap): Frame => {
    const seen = new Map<string, string>();
    for (const tr of snap.trips) if (!seen.has(tr.routeId)) seen.set(tr.routeId, tr.routeVer);
    return { at: now, snap, json: JSON.stringify({ type: "snapshot", data: snap }), routes: [...seen] };
  });
  frames.set(key, { at: now, p });
  p.catch(() => { if (frames.get(key)?.p === p) frames.delete(key); });
  if (frames.size > 200) for (const [k, e] of frames) if (now - e.at >= LIVE_TTL_MS) frames.delete(k);
  return p;
}

/** The route lines for these ids as one WebSocket message (sent once per connection, then only when a line changes). */
export async function routesFrame(ids: string[]): Promise<string> {
  const paths = await routePaths(ids);
  return JSON.stringify({ type: "routes", data: Object.fromEntries(ids.map((id) => [id, paths.get(id) ?? []])) });
}

/** Full snapshot with each trip's route line: for the first page render, SSE and /api/live?once=1. WebSockets use liveFrame. */
export async function liveSnapshot(v: Viewer): Promise<LiveSnapshot> {
  const f = await liveFrame(v);
  const paths = await routePaths([...new Set(f.snap.trips.map((x) => x.routeId))]);
  return { ...f.snap, trips: f.snap.trips.map((x) => ({ ...x, path: (paths.get(x.routeId) ?? []) as [number, number][] })) };
}

/** Geofence activity worth a glance in the control room: alarms, notifications, driver warnings and departures, last 6 hours. */
async function recentZoneActivity(v: Viewer) {
  try {
    const { zoneEventWhere } = await import("./geofence/access");
    const rows = await db.execute<{ id: string; zone_name: string; zone_kind: string | null; zone_type: string; event: string; outcome: string; at: Date | string; trip_id: string | null; geofence_id: string | null; incident_id: string | null; plate: string; private: boolean | null }>(sql`
      select e.id, e.zone_name, e.zone_kind, e.zone_type, e.event, e.outcome, e.at, e.trip_id, e.geofence_id, e.incident_id, vh.plate, (tr.kind = 'private') as private
      from zone_events e join vehicles vh on vh.id = e.vehicle_id left join trips tr on tr.id = e.trip_id
      where e.at > now() - interval '6 hours' and e.outcome in ('alarm', 'notified', 'warned', 'not_released', 'departed', 'unacknowledged') and ${zoneEventWhere(v, "e")}
      order by e.at desc limit 12`);
    return rows.map((r) => ({ id: r.id, zone: r.zone_name, kind: r.zone_kind, type: r.zone_type, event: r.event, outcome: r.outcome, at: new Date(r.at).toISOString(), tripId: r.trip_id, geofenceId: r.geofence_id, incidentId: r.incident_id, plate: r.plate, private: !!r.private }));
  } catch { return []; }
}

/**
 * AI extras for control rooms (operator, central, super admin): unusual-movement advisories, staff-only ETAs and the count of
 * new field reports. Agencies and the public never get these. Everything is empty when AI is off.
 */
async function liveAi(v: Viewer, opView: boolean, trips: { id: string; routeId: string; status: string; departedAt: Date | null; progress: number | null; expectedMinutes: number }[]) {
  const empty = { flags: { triage: false, nlSearch: false }, movement: [] as { tripId: string; kind: string; explanation: string; score: number; since: string }[], eta: {} as Record<string, { at: string; from: string; to: string; basis: string }>, reports: 0 };
  if (!opView) return empty;
  try {
    const { aiFlags } = await import("./ai/config");
    const f = await aiFlags("routeAnomaly", "eta", "triage", "nlSearch");
    const out = { ...empty, flags: { triage: f.triage, nlSearch: f.nlSearch } };
    if (f.routeAnomaly) {
      const { openAdvisories } = await import("./ai/movement");
      out.movement = (await openAdvisories(trips.map((t) => t.id))).map((a) => ({ tripId: a.tripId, kind: a.kind, explanation: a.explanation, score: a.score, since: a.createdAt.toISOString() }));
    }
    const moving = trips.filter((t) => t.status === "departed" && t.departedAt);
    if (f.eta && moving.length) {
      const { predictEta } = await import("./ai/movement");
      const profiles = await db.select({ routeId: schema.routeProfiles.routeId, durations: schema.routeProfiles.durations }).from(schema.routeProfiles).where(inArray(schema.routeProfiles.routeId, [...new Set(moving.map((t) => t.routeId))]));
      const dur = new Map(profiles.map((p) => [p.routeId, p.durations]));
      for (const t of moving) { const e = predictEta({ departedAt: t.departedAt!, progress: t.progress, expectedMinutes: t.expectedMinutes }, dur.get(t.routeId) ?? []); if (e) out.eta[t.id] = e; }
    }
    if (f.triage) { const { newReportCount } = await import("./ai/triage"); out.reports = await newReportCount(v); }
    return out;
  } catch (e) { console.error("[ai] live extras failed", (e as Error).message); return empty; }
}

const frscMemo = new Map<string, string | null>();
/** "FRSC 6" when the route mostly runs along FRSC critical corridor 6 (memoised per route and path length). */
function routeFrsc(routeId: string, path: [number, number][]): string | null {
  const k = `${routeId}:${path.length}`;
  if (!frscMemo.has(k)) { const c = routeCorridor(path); frscMemo.set(k, c ? c.key : null); if (frscMemo.size > 5000) frscMemo.clear(); }
  return frscShort(frscMemo.get(k) ?? null);
}
function frscShort(key: string | null | undefined) { const c = frscCorridor(key); return c ? `FRSC ${c.n}` : null; }
