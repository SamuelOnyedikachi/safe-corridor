import { and, eq, gt, inArray, or, sql } from "drizzle-orm";
import { touchWatch } from "@/lib/watch";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { isStaff } from "./permissions";
import { scopeFor } from "./live";
import { distanceToPath, pathLengthM, pointAlong, simplify, type LngLat } from "./geo";
import { nearestTown } from "./towns";
import { getSettings } from "./settings";
import { demoActive } from "./demo";
import { activeAdvisories, ADVISORY_KINDS, isAdvisoryKind, publicAdvisory } from "./advisories";

/**
 * Feed for the map-first home page. The server decides, per viewer and per vehicle, whether a vehicle is shown live or delayed:
 * - not signed in (or a driver): every vehicle is delayed by PUBLIC_DELAY_MINUTES, snapped to the road in ~2 km steps, with a masked plate,
 *   no trip code, no speed, no incident state and no passenger data;
 * - staff: live for vehicles inside their scope (super admin and central: all; operators: their own fleet; agencies: handed-over trips),
 *   delayed like the public for everything else.
 * The browser only animates between what it is given (progress + rate along the road), so it can never show more than the server allows.
 */

export type FeedStatus = "boarding" | "on_route" | "delayed" | "arrived";
export type FeedState = "ok" | "warn" | "alert" | "stale";
export interface FeedVehicle {
  id: string; mode: "live" | "delayed"; routeId: string; kind: string; model: string | null; plate: string; code: string | null;
  operator: string; origin: string; destination: string; status: FeedStatus; progress: number; rate: number; ageSec: number;
  near: string; nearState: string; state: FeedState | null; etaFrom: string | null; etaTo: string | null; departedAt: string | null;
  speedKph: number | null; off: LngLat | null; asOf: string; estimated: boolean;
  /** A traveller's own car (private trip). Never carries a plate, code, model or exact position unless the viewer may see it live. */
  private: boolean;
}
export interface FeedRoute { id: string; origin: string; destination: string; path: LngLat[] }
/** `kind` is "zone" for a standing risk zone, or a live road advisory kind (roadblock, flood, ...). Shapes are for staff only. */
export interface FeedAdvisory { id: string; name: string; kind: string; kindLabel: string; color: string | null; severity: "low" | "medium" | "high"; area: string; hours: string | null; until: string | null; center: LngLat; polygon: LngLat[] | null; shapes: GeoJSON.FeatureCollection | null; notes: string | null }
/** A custom geofence zone (staff only, scoped like the rest of the staff UI). */
export interface FeedGeofence { id: string; name: string; kind: string; kindLabel: string; color: string; severity: "low" | "medium" | "high"; hours: string; owner: string; polygon: LngLat[]; center: LngLat; inside: number }
export interface FeedAmbulance {
  id: string; name: string; status: "available" | "busy" | "en_route"; lon: number; lat: number; heading: number | null;
  sub: string | null;
}
export interface Feed {
  at: string;
  viewer: { mode: "live" | "delayed" | "mixed"; delayMin: number; staff: boolean; superAdmin: boolean; name: string | null };
  vehicles: FeedVehicle[]; routes: Record<string, FeedRoute>; parks: { id: string; name: string; lon: number; lat: number }[];
  ambulances?: FeedAmbulance[];
  geofences?: FeedGeofence[];
  advisories: FeedAdvisory[]; busiest: { name: string; count: number; routeIds: string[] }[];
  stats: { onRoad: number; tripsToday: number; arrivedToday: number; operators: number; boarding: number };
  demo: boolean;
}

type Pt = { at: number; progress: number; lon: number; lat: number };
interface ModelTrip {
  id: string; tenantId: string; code: string; status: string; routeId: string; kind: string; model: string | null; plate: string; operator: string;
  origin: string; destination: string; expectedMinutes: number; bufferM: number; lengthM: number; path: LngLat[];
  departedAt: number | null; arrivedAt: number | null; scheduledAt: number; offRouteM: number | null; speed: number | null; tripProgress: number;
  live: Pt[]; delayed: Pt[]; incident: "warn" | "alert" | null; priv: boolean;
  /** Government trips group (convoys): only staff who may see it live get it on the map; never the public. */
  gov: boolean;
}
interface Model {
  at: number; trips: ModelTrip[]; incidentTrips: Map<string, string>; corridors: (typeof schema.riskCorridors.$inferSelect)[]; road: (typeof schema.advisories.$inferSelect)[];
  parks: { id: string; name: string; lon: number; lat: number }[]; tripsToday: number; arrivedToday: number; demo: boolean; delayMin: number;
  geofences: (FeedGeofence & { tenantId: string | null })[];
}

const simplified = new Map<string, LngLat[]>();
function simplePath(id: string, path: LngLat[]) {
  const k = `${id}:${path.length}`;
  let p = simplified.get(k);
  if (!p) { p = path.length > 60 ? simplify(path, 0.0015) : path; simplified.set(k, p); if (simplified.size > 2000) simplified.clear(); }
  return p;
}

function lagosMidnight(now: Date) {
  const d = new Date(now.getTime() + 3_600_000); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - 3_600_000);
}

async function lastTwo(ids: string[], cutoff: Date) {
  const out = new Map<string, { at: Date; lat: number; lon: number }[]>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = await db.execute<{ trip_id: string; at: Date | string; lat: number; lon: number }>(sql`
      select trip_id, at, lat, lon from (
        select trip_id, at, lat, lon, row_number() over (partition by trip_id order by at desc) as rn
        from positions
        where trip_id in (${sql.join(chunk.map((x) => sql`${x}`), sql`, `)}) and at <= ${cutoff.toISOString()} and at > ${new Date(cutoff.getTime() - 6 * 3_600_000).toISOString()}
      ) x where rn <= 2 order by trip_id, at`);
    for (const r of rows) { const a = out.get(r.trip_id) ?? []; a.push({ at: new Date(r.at), lat: Number(r.lat), lon: Number(r.lon) }); out.set(r.trip_id, a); }
  }
  return out;
}

async function buildModel(now = new Date()): Promise<Model> {
  const delayMin = (await getSettings()).publicDelayMin;
  const delayMs = delayMin * 60_000;
  const recent = new Date(now.getTime() - delayMs - 30 * 60_000);
  const rows = await db.select({
    t: schema.trips, plate: schema.vehicles.plate, kind: schema.vehicles.kind, model: schema.vehicles.model, operator: schema.tenants.name, group: schema.tenants.groupKind, r: schema.routes,
  }).from(schema.trips)
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .where(or(inArray(schema.trips.status, ["boarding", "departed"]), and(eq(schema.trips.status, "arrived"), gt(schema.trips.arrivedAt, recent))))
    .limit(3000);
  const ids = rows.map((r) => r.t.id);
  const [live, delayed] = ids.length ? await Promise.all([lastTwo(ids, now), lastTwo(ids, new Date(now.getTime() - delayMs))]) : [new Map(), new Map()];
  const inc = await db.select({ id: schema.incidents.id, tripId: schema.incidents.tripId, severity: schema.incidents.severity }).from(schema.incidents)
    .where(inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]));
  const incByTrip = new Map<string, "warn" | "alert">();
  const incidentTrips = new Map<string, string>();
  for (const i of inc) if (i.tripId) { incidentTrips.set(i.id, i.tripId); incByTrip.set(i.tripId, i.severity === "high" ? "alert" : incByTrip.get(i.tripId) ?? "warn"); }

  const lengths = new Map<string, number>();
  const toPts = (path: LngLat[], pts: { at: Date; lat: number; lon: number }[] | undefined): Pt[] =>
    (pts ?? []).map((p) => ({ at: p.at.getTime(), lat: p.lat, lon: p.lon, progress: distanceToPath([p.lon, p.lat], path).progress }));
  const trips: ModelTrip[] = rows.map(({ t, plate, kind, model, operator, group, r }) => {
    const path = r.path as LngLat[];
    let len = lengths.get(r.id); if (len == null) { len = pathLengthM(path); lengths.set(r.id, len); }
    return {
      id: t.id, tenantId: t.tenantId, code: t.code, status: t.status, routeId: r.id, kind, model, plate, operator, origin: r.origin, destination: r.destination,
      expectedMinutes: r.expectedMinutes, bufferM: r.bufferM, lengthM: len, path, departedAt: t.departedAt?.getTime() ?? null, arrivedAt: t.arrivedAt?.getTime() ?? null,
      scheduledAt: t.scheduledAt.getTime(), offRouteM: t.offRouteM, speed: t.lastSpeedKph, tripProgress: t.progress ?? 0,
      live: toPts(path, live.get(t.id)), delayed: toPts(path, delayed.get(t.id)), incident: incByTrip.get(t.id) ?? null, priv: t.kind === "private", gov: group === "government",
    };
  });
  const corridors = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.active, true));
  const road = await activeAdvisories(now);
  const parks = (await db.select({ id: schema.parks.id, name: schema.parks.name, lon: schema.parks.lon, lat: schema.parks.lat, zone: schema.parks.zone, state: schema.parks.state }).from(schema.parks).where(eq(schema.parks.active, true)).limit(500));
  const midnight = lagosMidnight(now);
  const [{ n: tripsToday }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(sql`coalesce(${schema.trips.departedAt}, ${schema.trips.scheduledAt}) >= ${midnight.toISOString()} and ${schema.trips.status} <> 'cancelled'`);
  const [{ n: arrivedToday }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(and(eq(schema.trips.status, "arrived"), gt(schema.trips.arrivedAt, midnight)));
  // The walkthrough sample accounts (sc-demo-*) are also is_demo but are not the simulation: only simulation tenants count here.
  const demo = await demoActive();
  const geofences = await loadGeofences();
  return { at: now.getTime(), trips, incidentTrips, corridors, road, parks, tripsToday, arrivedToday, demo, delayMin, geofences };
}

async function loadGeofences(): Promise<Model["geofences"]> {
  try {
    const { ZONE_KIND_COLOR, ZONE_KIND_LABEL, isZoneKind, windowLabel } = await import("./geofence/core");
    const rows = await db.select({ g: schema.geofences, owner: schema.tenants.name }).from(schema.geofences).leftJoin(schema.tenants, eq(schema.tenants.id, schema.geofences.tenantId)).where(eq(schema.geofences.active, true)).limit(500);
    if (!rows.length) return [];
    const inside = await db.execute<{ k: string; n: number }>(sql`select zone_key as k, count(*)::int as n from zone_state where inside and zone_key like 'g:%' group by zone_key`);
    const insideBy = new Map(inside.map((r) => [String(r.k).slice(2), Number(r.n)]));
    return rows.map(({ g, owner }) => {
      const k = isZoneKind(g.kind) ? g.kind : "custom";
      const ring = g.ring as LngLat[];
      const poly = ring.length > 300 ? simplify(ring, 0.0005) : ring;
      return { id: g.id, tenantId: g.tenantId, name: g.name, kind: k, kindLabel: ZONE_KIND_LABEL[k], color: ZONE_KIND_COLOR[k], severity: g.severity, hours: windowLabel(g), owner: owner ?? "Platform", polygon: poly, center: [g.centerLon, g.centerLat] as LngLat, inside: insideBy.get(g.id) ?? 0 };
    });
  } catch { return []; } // table missing before migration 0011: no zones
}

let cached: { at: number; p: Promise<Model> } | null = null;
function model(): Promise<Model> {
  if (!cached || Date.now() - cached.at > 2500) {
    const p = buildModel();
    cached = { at: Date.now(), p };
    p.catch(() => { if (cached?.p === p) cached = null; });
  }
  return cached.p;
}
export function invalidateFeed() { cached = null; }
/** The cached feed model (exported for tests). */
export const liveModel = model;

/** "LSR-412-XA" → "LSR-•••-XA": enough to recognise a vehicle you know, not enough to track a stranger's. */
export function maskPlate(p: string) {
  const s = p.toUpperCase();
  const parts = s.split(/[-\s]/);
  if (parts.length >= 3) return [parts[0], "•••", parts[parts.length - 1]].join("-");
  if (parts.length === 2) return `${parts[0]}-•••`;
  return s.length > 4 ? s.slice(0, 3) + "•••" + s.slice(-2) : "•••";
}

const fmtTime = (ms: number) => new Date(ms).toISOString();
const hourFloor = (ms: number) => { const d = new Date(ms); d.setUTCMinutes(0, 0, 0); return d.getTime(); };

function vehicleFor(t: ModelTrip, live: boolean, nowMs: number, delayMin: number): FeedVehicle {
  const delayMs = delayMin * 60_000;
  const asOfMs = live ? nowMs : nowMs - delayMs;
  const durMs = Math.max(1, t.expectedMinutes) * 60_000;
  const nominal = 1 / (durMs / 1000);
  let status: FeedStatus = "on_route", progress = 0, rate = 0, ageSec = 0, estimated = false;
  let off: LngLat | null = null;
  const departedSeen = t.departedAt != null && t.departedAt <= asOfMs;
  const arrivedSeen = t.status === "arrived" && t.arrivedAt != null && t.arrivedAt <= asOfMs;
  const pts = live ? t.live : t.delayed;
  if (t.status === "boarding" || !departedSeen) { status = "boarding"; }
  else if (arrivedSeen) { status = "arrived"; progress = 1; }
  else {
    const b = pts[pts.length - 1], a = pts.length > 1 ? pts[0] : null;
    if (b) {
      progress = b.progress; ageSec = Math.max(0, (asOfMs - b.at) / 1000);
      if (live) {
        rate = a && b.at > a.at ? Math.max(0, Math.min(nominal * 3, (b.progress - a.progress) / ((b.at - a.at) / 1000))) : (t.speed ?? 0) > 3 ? nominal : 0;
        if (ageSec > 600) rate = 0;
        if ((t.offRouteM ?? 0) > t.bufferM) { off = [b.lon, b.lat]; rate = 0; }
      } else {
        const step = Math.max(0.002, 2000 / Math.max(1, t.lengthM));
        progress = Math.floor(b.progress / step) * step;
        rate = ageSec > 900 ? 0 : nominal;
      }
    } else {
      progress = Math.min(0.98, Math.max(0, (asOfMs - (t.departedAt ?? asOfMs)) / durMs)); rate = nominal; estimated = true;
    }
    const expected = (asOfMs - (t.departedAt ?? asOfMs)) / durMs;
    if (progress < expected - 0.12 || (t.status === "departed" && expected > 1.15)) status = "delayed";
  }
  const at = off ?? pointAlong(t.path, progress);
  const town = nearestTown(at);
  let etaFrom: string | null = null, etaTo: string | null = null;
  if (t.departedAt && status !== "arrived" && status !== "boarding") {
    if (live && rate > 0) { const e = nowMs + ((1 - progress) / rate) * 1000; etaFrom = fmtTime(e - 10 * 60_000); etaTo = fmtTime(e + 10 * 60_000); }
    else { const e = hourFloor(t.departedAt + durMs); etaFrom = fmtTime(e); etaTo = fmtTime(e + 3_600_000); }
  }
  let state: FeedState | null = null;
  if (live) state = t.incident ?? (t.status === "departed" && pts.length && nowMs - pts[pts.length - 1].at > 10 * 60_000 ? "stale" : off ? "warn" : "ok");
  return {
    id: t.id, mode: live ? "live" : "delayed", routeId: t.routeId, kind: t.kind, model: t.priv && !live ? null : t.model,
    plate: live ? t.plate : t.priv ? "Private car" : maskPlate(t.plate), code: live ? t.code : null, private: t.priv,
    operator: t.priv ? "Private trips" : t.operator,
    // Private trips: only town-level place names to the public (an LGA label could point at a home), never the traveller's own labels.
    origin: t.priv && !live ? nearestTown(t.path[0]).name : t.origin, destination: t.priv && !live ? nearestTown(t.path[t.path.length - 1]).name : t.destination, status, progress: Math.round(progress * 100000) / 100000, rate, ageSec: Math.round(ageSec),
    near: town.name, nearState: town.state, state, etaFrom, etaTo,
    departedAt: t.departedAt && departedSeen ? fmtTime(live ? t.departedAt : Math.round(t.departedAt / 900_000) * 900_000) : null,
    speedKph: live && status !== "arrived" ? (t.speed != null ? Math.round(t.speed) : null) : null, off, asOf: fmtTime(asOfMs), estimated,
  };
}

function centroid(poly: LngLat[]): LngLat { const n = poly.length || 1; return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n]; }


const OPEN_AMB = ["requested", "accepted", "en_route", "on_scene", "transporting"] as const;

async function loadAmbulances(): Promise<FeedAmbulance[]> {
  const providers = await db.select({
    id: schema.ambulanceProviders.id, name: schema.ambulanceProviders.orgName, available: schema.ambulanceProviders.available,
    lon: schema.ambulanceProviders.baseLon, lat: schema.ambulanceProviders.baseLat, lga: schema.ambulanceProviders.baseLga,
  }).from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.status, "verified")).limit(200);
  if (!providers.length) return [];
  const jobs = await db.select({
    id: schema.dispatches.id, providerId: schema.dispatches.providerId, status: schema.dispatches.status,
    lon: schema.dispatches.lastLon, lat: schema.dispatches.lastLat, unit: schema.dispatches.unit,
  }).from(schema.dispatches).where(and(eq(schema.dispatches.kind, "ambulance"), inArray(schema.dispatches.status, [...OPEN_AMB])));
  const jobBy = new Map<string, (typeof jobs)[number]>();
  for (const j of jobs) if (j.providerId) jobBy.set(j.providerId, j);
  const out: FeedAmbulance[] = [];
  for (const p of providers) {
    const j = jobBy.get(p.id);
    if (j && j.lon != null && j.lat != null) {
      out.push({ id: `job:${j.id}`, name: j.unit || p.name, status: "en_route", lon: j.lon, lat: j.lat, heading: null, sub: j.status.replace(/_/g, " ") });
    } else if (p.lon != null && p.lat != null) {
      out.push({ id: p.id, name: p.name, status: p.available ? "available" : "busy", lon: p.lon, lat: p.lat, heading: null, sub: p.lga ?? null });
    }
  }
  return out;
}

export async function mapFeed(v: Viewer | null): Promise<Feed> {
  touchWatch();
  const m = await model();
  const staff = !!v && isStaff(v);
  const scope = staff ? await scopeFor(v!) : null;
  const grantedTrips = new Set(scope && !scope.all ? scope.incidentIds.map((i) => m.incidentTrips.get(i)).filter(Boolean) as string[] : []);
  const canLive = (t: ModelTrip) => !!scope && (scope.all || scope.tenantIds.includes(t.tenantId) || grantedTrips.has(t.id));
  const nowMs = Date.now();
  const vehicles: FeedVehicle[] = [];
  const routes: Record<string, FeedRoute> = {};
  let liveN = 0;
  for (const t of m.trips) {
    const live = canLive(t);
    if (t.gov && !live) continue;
    if (live) liveN++;
    vehicles.push(vehicleFor(t, live, nowMs, m.delayMin));
    // Private trips run between LGA centres (never a home address); public labels are the nearest towns.
    const pubPriv = t.priv && !live;
    if (!routes[t.routeId]) routes[t.routeId] = { id: t.routeId, origin: pubPriv ? nearestTown(t.path[0]).name : t.origin, destination: pubPriv ? nearestTown(t.path[t.path.length - 1]).name : t.destination, path: simplePath(t.routeId, t.path) };
  }
  const pairs = new Map<string, { name: string; count: number; routeIds: Set<string> }>();
  for (const x of vehicles) {
    if (x.status === "arrived") continue;
    const [a, b] = [x.origin, x.destination].sort();
    const k = `${a}|${b}`;
    const e = pairs.get(k) ?? { name: `${a} ⇄ ${b}`, count: 0, routeIds: new Set<string>() };
    e.count++; e.routeIds.add(x.routeId); pairs.set(k, e);
  }
  const hourNow = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Lagos" }).format(new Date()));
  const advisories: FeedAdvisory[] = m.corridors.map((c) => {
    const poly = c.polygon as LngLat[];
    const ends = poly.length >= 4 ? [nearestTown(centroid([poly[0], poly[poly.length - 1]])).name, nearestTown(centroid([poly[1], poly[2]])).name] : [nearestTown(centroid(poly)).name];
    const area = [...new Set(ends)].join(" – ");
    const hours = c.activeFromHour != null && c.activeToHour != null ? `${String(c.activeFromHour).padStart(2, "0")}:00–${String(c.activeToHour).padStart(2, "0")}:00` : null;
    const activeNow = c.activeFromHour == null || c.activeToHour == null ? true : c.activeFromHour <= c.activeToHour ? hourNow >= c.activeFromHour && hourNow < c.activeToHour : hourNow >= c.activeFromHour || hourNow < c.activeToHour;
    return { id: c.id, name: c.name, kind: "zone", kindLabel: "Risk zone", color: null, severity: c.severity, area: area + (activeNow ? "" : " (not active now)"), hours, until: null, center: centroid(poly), polygon: staff ? poly : null, shapes: null, notes: staff ? c.notes : null } as FeedAdvisory;
  });
  const roadAdv: FeedAdvisory[] = m.road.filter((a) => staff || a.isPublic).map((a) => {
    const k = isAdvisoryKind(a.kind) ? ADVISORY_KINDS[a.kind] : ADVISORY_KINDS.other;
    const p = publicAdvisory(a);
    return { id: a.id, name: a.title, kind: a.kind, kindLabel: k.label, color: k.color, severity: a.severity, area: a.area ?? "", hours: null, until: p.until,
      center: staff ? [a.centerLon, a.centerLat] : p.center, polygon: null, shapes: staff ? (a.shapes as unknown as GeoJSON.FeatureCollection) : null, notes: staff ? a.details : null };
  });
  advisories.unshift(...roadAdv);
  advisories.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "high" ? -1 : b.severity === "high" ? 1 : 0));
  const moving = vehicles.filter((x) => x.status === "on_route" || x.status === "delayed");
  return {
    at: new Date(nowMs).toISOString(),
    viewer: { mode: liveN === 0 ? "delayed" : liveN === m.trips.length || scope?.all ? "live" : "mixed", delayMin: m.delayMin, staff, superAdmin: !!v?.isSuperAdmin, name: v?.user.displayName ?? null },
    vehicles, routes, parks: m.parks,
    ambulances: staff ? await loadAmbulances() : [],
    // Geofences: staff only. Platform zones for every staff member, an operator's own zones for its staff, all for central / super admin.
    geofences: staff && scope ? m.geofences.filter((g) => scope.all || g.tenantId === null || scope.tenantIds.includes(g.tenantId)).map(({ tenantId: _t, ...g }) => { void _t; return g; }) : [],
    advisories,
    busiest: [...pairs.values()].sort((a, b) => b.count - a.count).slice(0, 6).map((p) => ({ name: p.name, count: p.count, routeIds: [...p.routeIds] })),
    stats: { onRoad: moving.length, tripsToday: m.tripsToday, arrivedToday: m.arrivedToday, operators: new Set(m.trips.filter((t) => !t.priv).map((t) => t.tenantId)).size, boarding: vehicles.filter((x) => x.status === "boarding").length },
    demo: m.demo,
  };
}

/** Finds a trip on the map by its ticket code. Returns only the map id, so codes cannot be harvested from the public feed. */
export async function findByCode(code: string) {
  const c = code.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const full = c.startsWith("SC-") ? c : `SC-${c}`;
  const m = await model();
  return m.trips.find((t) => t.code === full && !t.gov)?.id ?? null;
}
