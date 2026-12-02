import { haversineM, nearestOnPath, simplify, type LngLat } from "./geo";

/**
 * Trail cleaning, snapping and deviation, computed in Safe Corridor on the route geometry we store.
 * No map API is involved, so the rules behave the same whichever base map or router is in use.
 */
export interface TrailPoint { at: Date; lat: number; lon: number; speedKph?: number | null }

/**
 * Removes what a GPS trace gets wrong: out-of-order and duplicate fixes, jitter while parked (steps under `minStepM`),
 * and impossible jumps (implied speed above `maxSpeedKph` from the last good fix).
 */
export function cleanTrail(points: TrailPoint[], opts: { maxSpeedKph?: number; minStepM?: number } = {}): TrailPoint[] {
  const maxV = (opts.maxSpeedKph ?? 200) / 3.6, minStep = opts.minStepM ?? 15;
  const sorted = [...points].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.lat === 0 && p.lon === 0)).sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: TrailPoint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    const last = out[out.length - 1];
    if (!last) { out.push(p); continue; }
    const dt = (p.at.getTime() - last.at.getTime()) / 1000;
    const d = haversineM([last.lon, last.lat], [p.lon, p.lat]);
    if (dt <= 0) continue;
    if (d / dt > maxV) {
      // A jump: accept it only if the next fix confirms the new place (a real gap after a dead zone), else drop it as a glitch.
      const next = sorted[i + 1];
      const confirmed = next && haversineM([p.lon, p.lat], [next.lon, next.lat]) / Math.max(1, (next.at.getTime() - p.at.getTime()) / 1000) <= maxV;
      if (!confirmed) continue;
    }
    if (d < minStep && i < sorted.length - 1) continue;
    out.push(p);
  }
  return out;
}

export interface SnappedPoint { at: Date; lon: number; lat: number; raw: LngLat; offM: number; snapped: boolean; progress: number }

/** Points within `bufferM` of the route are moved onto it; points further out keep their real position, so detours stay visible. */
export function snapTrail(points: TrailPoint[], path: LngLat[], bufferM: number): SnappedPoint[] {
  return points.map((p) => {
    const n = nearestOnPath([p.lon, p.lat], path);
    const snapped = n.distanceM <= bufferM;
    const at = snapped ? n.point : ([p.lon, p.lat] as LngLat);
    return { at: p.at, lon: at[0], lat: at[1], raw: [p.lon, p.lat], offM: Math.round(n.distanceM), snapped, progress: n.progress };
  });
}

export interface DeviationSegment { from: Date; to: Date; maxOffM: number; points: LngLat[] }

/** Runs of consecutive off-route points (beyond `bufferM`). */
export function deviationSegments(points: TrailPoint[], path: LngLat[], bufferM: number): DeviationSegment[] {
  const segs: DeviationSegment[] = [];
  let cur: DeviationSegment | null = null;
  for (const s of snapTrail(points, path, bufferM)) {
    if (!s.snapped) {
      if (!cur) { cur = { from: s.at, to: s.at, maxOffM: s.offM, points: [] }; segs.push(cur); }
      cur.to = s.at; cur.maxOffM = Math.max(cur.maxOffM, s.offM); cur.points.push(s.raw);
    } else cur = null;
  }
  return segs;
}

/**
 * Detour rule. A vehicle is on a detour when its newest cleaned fixes are all beyond the buffer, there are at least `minFixes`
 * of them, and they span at least `minSeconds`. A single glitchy fix never raises an alarm on its own.
 */
export function detour(recent: TrailPoint[], path: LngLat[], bufferM: number, opts: { minFixes?: number; minSeconds?: number } = {}) {
  const minFixes = opts.minFixes ?? 2, minSeconds = opts.minSeconds ?? 60;
  const clean = cleanTrail(recent, { minStepM: 0 });
  const snapped = snapTrail(clean, path, bufferM);
  let k = snapped.length;
  while (k > 0 && !snapped[k - 1].snapped) k--;
  const tail = snapped.slice(k);
  const offRouteM = snapped.length ? snapped[snapped.length - 1].offM : 0;
  if (tail.length < minFixes) return { onDetour: false, offRouteM, since: null as Date | null, fixes: tail.length };
  const span = (tail[tail.length - 1].at.getTime() - tail[0].at.getTime()) / 1000;
  return { onDetour: span >= minSeconds, offRouteM, since: tail[0].at, fixes: tail.length, maxOffM: Math.max(...tail.map((t) => t.offM)) };
}

/** Replay-ready trail: cleaned, snapped where on route, and thinned for drawing. */
export function replayTrail(points: TrailPoint[], path: LngLat[], bufferM: number) {
  const clean = cleanTrail(points);
  const snapped = snapTrail(clean, path, bufferM);
  const line = simplify(snapped.map((s) => [s.lon, s.lat] as LngLat), 0.0002);
  return { points: snapped, line, removed: points.length - clean.length, segments: deviationSegments(clean, path, bufferM) };
}
