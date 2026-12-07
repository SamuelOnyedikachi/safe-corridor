/**
 * Everyday ride detection (pure, no I/O). Points from a phone are cleaned (bad accuracy and GPS jitter dropped),
 * speeds are smoothed, and a ride is a stretch of sustained vehicle speed. Short stops (a danfo or keke picking up
 * people, traffic, a bus stop) up to STOP_MERGE_MS keep the ride going, so a journey with stops is one segment.
 * Co-travel: the rider's points are compared with a signed-up driver's track (same time, within 50 m, similar speed
 * and heading); 2 km or more together is recorded as an unconfirmed "same vehicle" suggestion, never as a fact.
 */
import { bearing, haversineM, pathLengthM, simplify, type LngLat } from "@/lib/geo";

export interface RawPoint { t: number; lat: number; lon: number; acc?: number | null; speedKph?: number | null; heading?: number | null }
export interface CleanPoint { t: number; at: LngLat; kph: number; heading: number | null; acc: number }
export interface Segment {
  startIdx: number; endIdx: number; startedAt: number; endedAt: number; open: boolean;
  distanceM: number; avgKph: number; maxKph: number; stops: number; path: LngLat[];
}

export const RIDE = {
  maxAccuracyM: 100, minDtMs: 5_000, maxKph: 200,
  vehicleKph: 25, sustainMs: 120_000, minDistanceM: 1_000, minStraightness: 0.25,
  movingKph: 8, stopMergeMs: 5 * 60_000, gapEndMs: 10 * 60_000, openAfterMs: 5 * 60_000,
} as const;

const median3 = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

/** Drops inaccurate and too-close-in-time points, works out speed from movement (jitter inside the accuracy circle is 0), smooths it. */
export function clean(raw: RawPoint[]): CleanPoint[] {
  const pts = raw.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Number.isFinite(p.t) && (p.acc == null || p.acc <= RIDE.maxAccuracyM))
    .sort((a, b) => a.t - b.t);
  const kept: RawPoint[] = [];
  for (const p of pts) { const last = kept[kept.length - 1]; if (!last || p.t - last.t >= RIDE.minDtMs) kept.push(p); }
  const out: CleanPoint[] = [];
  for (let i = 0; i < kept.length; i++) {
    const p = kept[i], at: LngLat = [p.lon, p.lat], acc = Math.max(5, p.acc ?? 20);
    let kph = 0, heading: number | null = p.heading ?? null;
    if (i > 0) {
      const q = kept[i - 1], d = haversineM([q.lon, q.lat], at), dt = (p.t - q.t) / 1000;
      const jitter = d <= Math.max(acc, q.acc ?? 20) * 0.6;
      kph = jitter ? 0 : (d / dt) * 3.6;
      if (!jitter && d > 3) heading = heading ?? bearing([q.lon, q.lat], at);
      // A reported GPS speed helps when we have it, but never invents movement.
      if (p.speedKph != null && p.speedKph >= 0 && !jitter) kph = (kph + p.speedKph) / 2;
    }
    out.push({ t: p.t, at, kph: Math.min(kph, RIDE.maxKph * 1.5), heading, acc });
  }
  // Median of 3 removes single spikes; anything still over the cap is a GPS jump, not a vehicle.
  const sm = out.map((p, i) => ({ ...p, kph: i === 0 || i === out.length - 1 ? p.kph : median3(out[i - 1].kph, p.kph, out[i + 1].kph) }));
  return sm.filter((p) => p.kph <= RIDE.maxKph);
}

/** Ride segments in a cleaned track. `now` decides whether the last one is still open. */
export function detectSegments(pts: CleanPoint[], now = Date.now()): Segment[] {
  const segs: Segment[] = [];
  let start = -1, fastMs = 0, slowSince = -1, stops = 0, maxKph = 0, inStop = false;
  const close = (endIdx: number, open: boolean) => {
    const slice = pts.slice(start, endIdx + 1), path = slice.map((p) => p.at);
    const dist = pathLengthM(path), straight = dist > 0 ? haversineM(path[0], path[path.length - 1]) / dist : 0;
    const dur = slice[slice.length - 1].t - slice[0].t;
    if (fastMs >= RIDE.sustainMs && dist >= RIDE.minDistanceM && straight >= RIDE.minStraightness) {
      segs.push({ startIdx: start, endIdx, startedAt: slice[0].t, endedAt: slice[slice.length - 1].t, open, distanceM: Math.round(dist),
        avgKph: dur > 0 ? Math.round((dist / (dur / 1000)) * 3.6 * 10) / 10 : 0, maxKph: Math.round(maxKph), stops, path: simplify(path, 0.00008) });
    }
    start = -1; fastMs = 0; slowSince = -1; stops = 0; maxKph = 0; inStop = false;
  };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], prev = pts[i - 1];
    if (start >= 0 && prev && p.t - prev.t > RIDE.gapEndMs) close(slowSince >= 0 ? slowSince : i - 1, false);
    if (start < 0) {
      if (p.kph >= RIDE.vehicleKph) { start = Math.max(0, i - 1); maxKph = p.kph; fastMs = prev ? p.t - prev.t : 0; }
      continue;
    }
    const dt = prev ? p.t - prev.t : 0;
    if (p.kph >= RIDE.vehicleKph) fastMs += dt;
    maxKph = Math.max(maxKph, p.kph);
    if (p.kph < RIDE.movingKph) {
      if (slowSince < 0) slowSince = i;
      if (p.t - pts[slowSince].t > RIDE.stopMergeMs) { close(slowSince, false); continue; }
    } else {
      if (slowSince >= 0 && p.t - pts[slowSince].t >= 20_000 && !inStop) stops++;
      slowSince = -1; inStop = false;
    }
  }
  if (start >= 0) {
    const last = pts[pts.length - 1];
    const stoppedLong = slowSince >= 0 && last.t - pts[slowSince].t > RIDE.stopMergeMs;
    const open = !stoppedLong && now - last.t < RIDE.openAfterMs + RIDE.stopMergeMs;
    close(slowSince >= 0 && !open ? slowSince : pts.length - 1, open);
  }
  return segs;
}

/* ---------------- Co-travel ---------------- */

export interface TrackPoint { t: number; at: LngLat; kph: number | null; heading: number | null }
export interface CoTravel { matchedM: number; fraction: number; samples: number; medianGapM: number }
export const CO = { maxDtMs: 30_000, maxGapM: 50, maxSpeedDiff: 15, maxHeadingDiff: 35, minMatchedM: 2_000, minFraction: 0.5 } as const;

const angleDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** Nearest driver point in time (binary search). */
function nearestInTime(track: TrackPoint[], t: number): TrackPoint | null {
  let lo = 0, hi = track.length - 1;
  if (hi < 0) return null;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (track[mid].t < t) lo = mid + 1; else hi = mid; }
  const cands = [track[lo], track[lo - 1]].filter(Boolean) as TrackPoint[];
  const best = cands.sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  return best && Math.abs(best.t - t) <= CO.maxDtMs ? best : null;
}

/**
 * How far the rider travelled alongside the driver: consecutive rider points both close to the driver (same moment,
 * ≤ 50 m) with similar speed and heading count their distance. Stationary moments together (a stop) keep the run going.
 */
export function coTravel(rider: CleanPoint[], driver: TrackPoint[]): CoTravel {
  const track = [...driver].sort((a, b) => a.t - b.t);
  let matched = 0, samples = 0; const gaps: number[] = []; let prevOk: CleanPoint | null = null;
  for (const p of rider) {
    const d = nearestInTime(track, p.t);
    let ok = false;
    if (d) {
      const gap = haversineM(p.at, d.at);
      const speedOk = d.kph == null || Math.abs(d.kph - p.kph) <= CO.maxSpeedDiff;
      const headOk = d.heading == null || p.heading == null || p.kph < 10 || (d.kph ?? 0) < 10 || angleDiff(d.heading, p.heading) <= CO.maxHeadingDiff;
      ok = gap <= CO.maxGapM && speedOk && headOk;
      if (ok) { gaps.push(gap); samples++; }
    }
    if (ok && prevOk) matched += haversineM(prevOk.at, p.at);
    prevOk = ok ? p : null;
  }
  const total = pathLengthM(rider.map((p) => p.at));
  gaps.sort((a, b) => a - b);
  return { matchedM: Math.round(matched), fraction: total > 0 ? Math.round((matched / total) * 100) / 100 : 0, samples, medianGapM: gaps.length ? Math.round(gaps[gaps.length >> 1]) : 0 };
}

export const isSameVehicle = (c: CoTravel) => c.matchedM >= CO.minMatchedM && c.fraction >= CO.minFraction;

/* ---------------- Family ETA ---------------- */

/** "4 min from David" / "Arriving now" (under about 45 seconds or 60 m away). */
export function etaLabel(minutes: number | null, distanceM: number, firstName: string): string {
  if (distanceM < 60 || (minutes != null && minutes < 0.75)) return "Arriving now";
  const m = Math.max(1, Math.round(minutes ?? 1));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min from ${firstName}` : `${m} min from ${firstName}`;
}
