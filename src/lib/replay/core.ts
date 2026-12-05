/**
 * Map replay (time travel): the pure parts, shared by the server, the browser and the tests.
 *  - the wire format of a replay chunk (one time window of tracks, incidents, zone events, zones and overlays);
 *  - chunking, merging and clamping windows to the position-retention period;
 *  - interpolating a vehicle between its stored fixes, and building the frame shown at one moment.
 * Times are epoch milliseconds throughout. Nothing here touches the database or the DOM.
 */
import { bearing, type LngLat } from "@/lib/geo";

/** [time ms, lon, lat, speed km/h | null, heading degrees | null] */
export type ReplayPoint = [number, number, number, number | null, number | null];

export interface ReplayTrack {
  /** Vehicle id + trip id: one track per trip. */
  key: string; vehicleId: string; tripId: string; tenantId: string;
  code: string; plate: string; operator: string; kind: string | null;
  origin: string; destination: string; private: boolean; gov: boolean;
  pts: ReplayPoint[];
  /** Trip status changes [time ms, status], oldest first (the one in force at the window start comes first). */
  status: [number, string][];
}
export interface ReplayIncident {
  id: string; at: number; lon: number; lat: number; trigger: string; label: string; severity: string;
  ackAt: number | null; confirmedAt: number | null; closedAt: number | null; status: string;
  tripId: string | null; code: string | null; plate: string; operator: string;
}
export interface ReplayZoneEvent {
  id: string; at: number; lon: number; lat: number; zoneType: string; zone: string; geofenceId: string | null;
  event: string; outcome: string; tripId: string | null; plate: string; code: string | null; private: boolean;
}
export interface ReplayZone {
  id: string; rev: number; name: string; kind: string; color: string; severity: string; hours: string;
  from: number; to: number | null; ring: LngLat[]; center: LngLat; tenantId: string | null;
}
export interface ReplayOverlay {
  id: string; type: "advisory" | "risk_zone" | "hotspot"; name: string; color: string; severity: string;
  from: number; to: number | null; features: GeoJSON.Feature[];
}
export interface ReplayChunk {
  from: number; to: number;
  tracks: ReplayTrack[]; incidents: ReplayIncident[]; zoneEvents: ReplayZoneEvent[]; zones: ReplayZone[]; overlays: ReplayOverlay[];
  /** Set when part of the window is older than the position-retention period (no positions are kept before it). */
  retentionFrom?: number;
  truncated?: boolean;
}
export type ReplayData = Omit<ReplayChunk, "from" | "to" | "truncated"> & { from: number; to: number; loaded: [number, number][] };

export const MIN = 60_000;
export const HOUR = 60 * MIN;
/** Chunks the client asks for: one hour, aligned to the hour so they cache and merge cleanly. */
export const CHUNK_MS = HOUR;
/** Longest window one request may ask for. */
export const MAX_WINDOW_MS = 6 * HOUR;
/** A vehicle is drawn from its first fix until this long after its last one (marked "no signal" after STALE_MS). */
export const HOLD_MS = 10 * MIN;
export const STALE_MS = 3 * MIN;
/** Gaps longer than this between two fixes are not interpolated: the vehicle waits at the earlier fix. */
export const MAX_GAP_MS = 15 * MIN;
/** Zone events stay on the map this long after they happen; new incidents pulse for PULSE_MS. */
export const EVENT_VISIBLE_MS = 15 * MIN;
export const PULSE_MS = 2 * MIN;
/** Playback speeds offered in the media bar (1x = real time). */
export const SPEEDS = [1, 2, 5, 10, 30, 60, 120, 300, 600] as const;
export type Speed = (typeof SPEEDS)[number];

/** Aligned chunk starts that cover [from, to). */
export function chunkStarts(from: number, to: number, size = CHUNK_MS): number[] {
  if (!(to > from)) return [];
  const out: number[] = [];
  for (let s = Math.floor(from / size) * size; s < to; s += size) out.push(s);
  return out;
}

/** Clamp a requested window: never in the future, never longer than MAX_WINDOW_MS, and not before the retention limit. */
export function clampWindow(from: number, to: number, opts: { now: number; retentionDays: number; maxMs?: number }): { from: number; to: number; retentionFrom: number; clipped: boolean } | null {
  const retentionFrom = opts.now - opts.retentionDays * 24 * HOUR;
  let f = Math.max(from, retentionFrom), t = Math.min(to, opts.now);
  if (t - f > (opts.maxMs ?? MAX_WINDOW_MS)) t = f + (opts.maxMs ?? MAX_WINDOW_MS);
  if (!(t > f)) return null;
  return { from: f, to: t, retentionFrom, clipped: f !== from || t !== to };
}

/** Keep one fix per vehicle every `stepMs` (the last one in each step), always keeping the first and last fix. */
export function downsample(pts: ReplayPoint[], stepMs: number): ReplayPoint[] {
  if (pts.length <= 2 || stepMs <= 0) return pts.slice();
  const out: ReplayPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    const b = Math.floor(pts[i][0] / stepMs);
    const last = i === pts.length - 1;
    if (i === 0 || last || Math.floor(pts[i + 1][0] / stepMs) !== b) out.push(pts[i]);
  }
  return out;
}

const byTime = (a: { 0: number } | { at: number }, b: { 0: number } | { at: number }) => ("at" in a ? a.at : a[0]) - ("at" in b ? b.at : b[0]);

function mergePts(a: ReplayPoint[], b: ReplayPoint[]): ReplayPoint[] {
  if (!a.length) return b.slice();
  if (!b.length) return a.slice();
  const m = new Map<number, ReplayPoint>();
  for (const p of a) m.set(p[0], p);
  for (const p of b) m.set(p[0], p);
  return [...m.values()].sort((x, y) => x[0] - y[0]);
}
function mergeStatus(a: [number, string][], b: [number, string][]): [number, string][] {
  const m = new Map<string, [number, string]>();
  for (const s of [...a, ...b]) m.set(`${s[0]}|${s[1]}`, s);
  return [...m.values()].sort((x, y) => x[0] - y[0]);
}
function mergeById<T extends { id: string }>(a: T[], b: T[], key: (x: T) => string = (x) => x.id): T[] {
  const m = new Map<string, T>();
  for (const x of a) m.set(key(x), x);
  for (const x of b) m.set(key(x), x);
  return [...m.values()];
}

/** Merge loaded chunks (any order, overlapping or not) into one data set. */
export function mergeChunks(chunks: ReplayChunk[], into?: ReplayData): ReplayData {
  const out: ReplayData = into ? { ...into, tracks: into.tracks.slice(), loaded: into.loaded.slice() } : { from: Infinity, to: -Infinity, tracks: [], incidents: [], zoneEvents: [], zones: [], overlays: [], loaded: [] };
  const tracks = new Map(out.tracks.map((t) => [t.key, t]));
  for (const c of chunks) {
    out.from = Math.min(out.from, c.from); out.to = Math.max(out.to, c.to);
    out.loaded.push([c.from, c.to]);
    for (const t of c.tracks) {
      const cur = tracks.get(t.key);
      tracks.set(t.key, cur ? { ...cur, pts: mergePts(cur.pts, t.pts), status: mergeStatus(cur.status, t.status) } : { ...t, pts: t.pts.slice(), status: t.status.slice() });
    }
    out.incidents = mergeById(out.incidents, c.incidents);
    out.zoneEvents = mergeById(out.zoneEvents, c.zoneEvents).sort(byTime);
    out.zones = mergeById(out.zones, c.zones, (z) => `${z.id}:${z.rev}`);
    out.overlays = mergeById(out.overlays, c.overlays, (o) => `${o.type}:${o.id}`);
    if (c.retentionFrom != null) out.retentionFrom = Math.max(out.retentionFrom ?? -Infinity, c.retentionFrom);
  }
  out.tracks = [...tracks.values()];
  out.loaded = mergeRanges(out.loaded);
  return out;
}

/** Union of [from, to) ranges, sorted. */
export function mergeRanges(r: [number, number][]): [number, number][] {
  const s = r.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}
/** Whether [from, to) is fully covered by the loaded ranges. */
export const isLoaded = (loaded: [number, number][], from: number, to: number) => loaded.some(([a, b]) => a <= from && b >= to);

/** Index of the last point at or before t (-1 if none). Binary search. */
export function lastIndexAtOrBefore(pts: ReplayPoint[], t: number): number {
  let lo = 0, hi = pts.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
function lerpAngle(a: number, b: number, f: number) {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * f + 360) % 360;
}

export interface Interp { p: LngLat; heading: number; speed: number | null; stale: boolean; ageMs: number; fixAt: number }

/**
 * Where a vehicle was at time t: linear between the two fixes around t, holding at the last fix for HOLD_MS.
 * Returns null before the first fix, after the hold, or when no fixes are loaded.
 */
export function positionAt(pts: ReplayPoint[], t: number, opts: { holdMs?: number; maxGapMs?: number; staleMs?: number } = {}): Interp | null {
  const hold = opts.holdMs ?? HOLD_MS, maxGap = opts.maxGapMs ?? MAX_GAP_MS, staleMs = opts.staleMs ?? STALE_MS;
  if (!pts.length) return null;
  const i = lastIndexAtOrBefore(pts, t);
  if (i < 0) return null;
  const a = pts[i];
  const b = pts[i + 1];
  const headingOf = (x: ReplayPoint, y?: ReplayPoint) => (x[4] != null ? x[4] : y && (y[1] !== x[1] || y[2] !== x[2]) ? bearing([x[1], x[2]], [y[1], y[2]]) : 0);
  if (b && b[0] - a[0] <= maxGap && b[0] > a[0]) {
    const f = (t - a[0]) / (b[0] - a[0]);
    const moved = b[1] !== a[1] || b[2] !== a[2];
    const ha = moved ? bearing([a[1], a[2]], [b[1], b[2]]) : headingOf(a, b);
    const hb = b[4] != null ? b[4] : ha;
    return { p: [lerp(a[1], b[1], f), lerp(a[2], b[2], f)], heading: lerpAngle(ha, hb, f * f), speed: a[3] != null && b[3] != null ? lerp(a[3], b[3], f) : a[3] ?? b[3], stale: false, ageMs: t - a[0], fixAt: a[0] };
  }
  const age = t - a[0];
  if (age > hold) return null;
  const prev = pts[i - 1];
  return { p: [a[1], a[2]], heading: a[4] ?? (prev ? bearing([prev[1], prev[2]], [a[1], a[2]]) : 0), speed: a[3], stale: age > staleMs, ageMs: age, fixAt: a[0] };
}

/** The trail behind a vehicle: fixes from t - windowMs up to t, ending exactly at the interpolated position. */
export function trailAt(pts: ReplayPoint[], t: number, windowMs = 20 * MIN): LngLat[] {
  const i = lastIndexAtOrBefore(pts, t);
  if (i < 0) return [];
  const out: LngLat[] = [];
  for (let k = i; k >= 0 && pts[k][0] >= t - windowMs; k--) out.push([pts[k][1], pts[k][2]]);
  out.reverse();
  const here = positionAt(pts, t);
  if (here) out.push(here.p);
  return out;
}

/** Trip status in force at t (the latest change at or before t), or the first known one. */
export function statusAt(status: [number, string][], t: number): string | null {
  let s: string | null = null;
  for (const [at, st] of status) { if (at <= t) s = st; else break; }
  return s ?? null;
}

/** Incident phase at t: null if not yet raised or already closed. */
export function incidentPhase(i: Pick<ReplayIncident, "at" | "ackAt" | "confirmedAt" | "closedAt" | "status">, t: number): "open" | "acknowledged" | "confirmed" | null {
  if (t < i.at) return null;
  if (i.closedAt != null && t >= i.closedAt) return null;
  if (i.closedAt == null && (i.status === "closed" || i.status === "false_alarm")) return null;
  if (i.confirmedAt != null && t >= i.confirmedAt) return "confirmed";
  if (i.ackAt != null && t >= i.ackAt) return "acknowledged";
  return "open";
}

export const validAt = (x: { from: number; to: number | null }, t: number) => x.from <= t && (x.to == null || t < x.to);

export interface FrameVehicle {
  key: string; vehicleId: string; tripId: string; tenantId: string; code: string; plate: string; operator: string; kind: string | null;
  origin: string; destination: string; private: boolean; gov: boolean;
  p: LngLat; heading: number; speed: number | null; stale: boolean; status: string; fixAt: number; incident: boolean;
}
export interface Frame {
  t: number;
  vehicles: FrameVehicle[];
  incidents: (ReplayIncident & { phase: "open" | "acknowledged" | "confirmed"; fresh: boolean })[];
  zoneEvents: (ReplayZoneEvent & { ageMs: number })[];
  zones: ReplayZone[];
  overlays: ReplayOverlay[];
}

/** Everything shown on the map at time t. */
export function frameAt(data: Pick<ReplayData, "tracks" | "incidents" | "zoneEvents" | "zones" | "overlays">, t: number): Frame {
  const incidents: Frame["incidents"] = [];
  const incTrips = new Set<string>();
  for (const i of data.incidents) {
    const phase = incidentPhase(i, t);
    if (!phase) continue;
    incidents.push({ ...i, phase, fresh: t - i.at < PULSE_MS });
    if (i.tripId) incTrips.add(i.tripId);
  }
  const vehicles: FrameVehicle[] = [];
  for (const tr of data.tracks) {
    const pos = positionAt(tr.pts, t);
    if (!pos) continue;
    const st = statusAt(tr.status, t) ?? "departed";
    if (st === "arrived" && pos.ageMs > STALE_MS) continue;
    vehicles.push({
      key: tr.key, vehicleId: tr.vehicleId, tripId: tr.tripId, tenantId: tr.tenantId, code: tr.code, plate: tr.plate, operator: tr.operator, kind: tr.kind,
      origin: tr.origin, destination: tr.destination, private: tr.private, gov: tr.gov,
      p: pos.p, heading: pos.heading, speed: pos.speed, stale: pos.stale, status: st, fixAt: pos.fixAt, incident: incTrips.has(tr.tripId),
    });
  }
  const zoneEvents = data.zoneEvents.filter((e) => e.at <= t && t - e.at < EVENT_VISIBLE_MS).map((e) => ({ ...e, ageMs: t - e.at }));
  return { t, vehicles, incidents, zoneEvents, zones: data.zones.filter((z) => validAt(z, t)), overlays: data.overlays.filter((o) => validAt(o, t)) };
}

export interface ReplayMarker { at: number; kind: "incident" | "zone"; tone: "alert" | "warn" | "info"; label: string; id: string }
/** Scrubber markers in [from, to): incidents (by severity) and zone events (alarms stand out). */
export function markersIn(data: Pick<ReplayData, "incidents" | "zoneEvents">, from: number, to: number): ReplayMarker[] {
  const out: ReplayMarker[] = [];
  for (const i of data.incidents) if (i.at >= from && i.at < to) out.push({ at: i.at, kind: "incident", tone: i.severity === "high" ? "alert" : "warn", label: i.label, id: i.id });
  for (const e of data.zoneEvents) if (e.at >= from && e.at < to) out.push({ at: e.at, kind: "zone", tone: e.outcome === "alarm" ? "alert" : e.outcome === "notified" || e.outcome === "warned" ? "warn" : "info", label: `${e.event} · ${e.zone}`, id: e.id });
  return out.sort((a, b) => a.at - b.at);
}

/** Next/previous marker time from t (for the step buttons); null at the ends. */
export function nextMarker(markers: ReplayMarker[], t: number, dir: 1 | -1): number | null {
  if (dir > 0) { for (const m of markers) if (m.at > t + 999) return m.at; return null; }
  for (let i = markers.length - 1; i >= 0; i--) if (markers[i].at < t - 999) return markers[i].at;
  return null;
}

/** Advance the playhead by a wall-clock delta at a speed, stopping at `end` (returns [t, reachedEnd]). */
export function advance(t: number, dtMs: number, speed: number, end: number): [number, boolean] {
  const n = t + Math.max(0, dtMs) * speed;
  return n >= end ? [end, true] : [n, false];
}

/** How far the rewind / fast-forward buttons jump at a speed: about 10 s of playback, at least one minute. */
export const jumpMs = (speed: number) => Math.max(MIN, Math.round((speed * 10_000) / MIN) * MIN);
/** How far one step (paused) moves: a minute at slow speeds, more when playing fast. */
export const stepMs = (speed: number) => (speed >= 300 ? 10 * MIN : speed >= 60 ? 5 * MIN : MIN);

const WAT = "Africa/Lagos";
/** "14:05:30" in WAT. */
export const fmtClock = (ms: number, seconds = true) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: false, timeZone: WAT }).format(new Date(ms));
/** "Sat 5 Dec" in WAT. */
export const fmtDay = (ms: number) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: WAT }).format(new Date(ms));
/** "2026-12-05T14:05" for a datetime-local input, in WAT (UTC+1, no daylight saving). */
export const toWatInput = (ms: number) => new Date(ms + HOUR).toISOString().slice(0, 16);
/** Parse a datetime-local value typed in WAT. */
export const fromWatInput = (s: string): number | null => { const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?$/.exec(s); if (!m) return null; const t = Date.parse(`${m[1]}T${m[2]}${m[3] ?? ":00"}+01:00`); return Number.isFinite(t) ? t : null; };
