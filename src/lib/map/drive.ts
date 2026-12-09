/**
 * Driving between updates, in the browser only. A vehicle that receives a new position does not jump: it follows the road
 * (when the route line is known and both positions are on it) or glides in a straight line, taking about as long as the
 * gap between updates. Only vehicles in view are animated; the rest are placed at their latest position at once.
 */
import { bearing, distanceToPath, haversineM, pointAlong, type LngLat } from "@/lib/geo";

export interface DriveInput { id: string; lon: number; lat: number; path?: LngLat[] | null }
export interface DriveState {
  from: LngLat; to: LngLat; t0: number; dur: number;
  path?: LngLat[]; fromF: number; toF: number;
  /** Where the vehicle is drawn now. */
  shown: LngLat; heading: number | null;
}

/** A gap bigger than this is a new trip or a reroute, not driving: place the vehicle there at once. */
export const SNAP_M = 40_000;
export const MIN_DUR_MS = 2_000;
export const MAX_DUR_MS = 14_000;
const ON_ROAD_M = 3_000;

export const clampDur = (sinceLastUpdateMs: number | null) => Math.min(MAX_DUR_MS, Math.max(MIN_DUR_MS, sinceLastUpdateMs ?? 10_000));

/** Plan the move from where the vehicle is drawn now to its newest position. */
export function plan(prev: DriveState | undefined, v: DriveInput, now: number, dur: number): DriveState {
  const to: LngLat = [v.lon, v.lat];
  const start = prev?.shown ?? to;
  const d = prev ? haversineM(start, to) : 0;
  const rest: DriveState = { from: to, to, t0: now, dur, fromF: 0, toF: 0, shown: to, heading: null };
  if (!prev || d < 2 || d > SNAP_M) return rest;
  const path = v.path && v.path.length > 1 ? v.path : undefined;
  if (path) {
    const a = distanceToPath(start, path), b = distanceToPath(to, path);
    if (a.distanceM < ON_ROAD_M && b.distanceM < ON_ROAD_M && b.progress >= a.progress - 0.0005 && b.progress - a.progress < 0.3) {
      return { from: start, to, t0: now, dur, path, fromF: a.progress, toF: Math.max(a.progress, b.progress), shown: start, heading: prev.heading };
    }
  }
  return { from: start, to, t0: now, dur, fromF: 0, toF: 0, shown: start, heading: bearing(start, to) };
}

/** Where the vehicle is at `now`, and whether it has arrived. Updates `s.shown` and `s.heading`. */
export function step(s: DriveState, now: number): boolean {
  const k = Math.min(1, Math.max(0, (now - s.t0) / s.dur));
  if (s.path) {
    const f = s.fromF + (s.toF - s.fromF) * k;
    s.shown = pointAlong(s.path, f);
    s.heading = bearing(s.shown, pointAlong(s.path, Math.min(1, f + 0.002)));
  } else {
    s.shown = [s.from[0] + (s.to[0] - s.from[0]) * k, s.from[1] + (s.to[1] - s.from[1]) * k];
  }
  if (k >= 1) { s.shown = s.to; return true; }
  return false;
}

/** True when the state still needs frames. */
export const moving = (s: DriveState, now: number) => now - s.t0 < s.dur && (s.shown[0] !== s.to[0] || s.shown[1] !== s.to[1]);
