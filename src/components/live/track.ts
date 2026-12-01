export type LngLat = [number, number];
export interface Track { path: LngLat[]; cum: number[]; total: number }

const K = Math.PI / 180;
/** Cumulative distances along a route (equirectangular, fine at country scale), so per-frame lookups are cheap. */
export function makeTrack(path: LngLat[]): Track {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1], [x1, y1] = path[i];
    const dx = (x1 - x0) * Math.cos(((y0 + y1) / 2) * K), dy = y1 - y0;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  return { path, cum, total: cum[cum.length - 1] || 1 };
}

function seg(t: Track, f: number) {
  const target = Math.max(0, Math.min(1, f)) * t.total;
  let lo = 1, hi = t.cum.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (t.cum[mid] < target) lo = mid + 1; else hi = mid; }
  const i = Math.max(1, lo);
  const len = t.cum[i] - t.cum[i - 1];
  return { i, u: len > 0 ? (target - t.cum[i - 1]) / len : 0 };
}

export function pointAt(t: Track, f: number): { p: LngLat; bearing: number } {
  if (t.path.length === 1) return { p: t.path[0], bearing: 0 };
  const { i, u } = seg(t, f);
  const a = t.path[i - 1], b = t.path[i];
  const p: LngLat = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const dx = (b[0] - a[0]) * Math.cos(a[1] * K), dy = b[1] - a[1];
  return { p, bearing: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}

/** The part of the route between two fractions, for the travelled / remaining trail of the selected vehicle. */
export function sliceTrack(t: Track, f0: number, f1: number): LngLat[] {
  if (f1 <= f0) return [];
  const s = seg(t, f0), e = seg(t, f1);
  return [pointAt(t, f0).p, ...t.path.slice(s.i, e.i), pointAt(t, f1).p];
}

export function bounds(points: LngLat[]): [LngLat, LngLat] | null {
  if (!points.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [[x0, y0], [x1, y1]];
}
