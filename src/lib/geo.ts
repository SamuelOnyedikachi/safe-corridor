export type LngLat = [number, number];

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthM(path: LngLat[]): number {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += haversineM(path[i - 1], path[i]);
  return d;
}

/** Distance from p to a polyline, plus how far along it (0–1) the closest point lies. */
export function distanceToPath(p: LngLat, path: LngLat[]): { distanceM: number; progress: number; along: number } {
  if (path.length === 0) return { distanceM: Infinity, progress: 0, along: 0 };
  if (path.length === 1) return { distanceM: haversineM(p, path[0]), progress: 0, along: 0 };
  const lat0 = rad(p[1]);
  const kx = Math.cos(lat0) * (R * Math.PI / 180);
  const ky = R * Math.PI / 180;
  let best = Infinity, bestAlong = 0, cum = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky;
    const bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : -(ax * dx + ay * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    const d = Math.sqrt(cx * cx + cy * cy);
    const segLen = haversineM(a, b);
    if (d < best) { best = d; bestAlong = cum + t * segLen; }
    cum += segLen;
  }
  return { distanceM: best, progress: cum === 0 ? 0 : bestAlong / cum, along: bestAlong };
}

export function pointInPolygon(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    const hit = (yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

export function bearing(a: LngLat, b: LngLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Point at a fraction (0–1) along a path. */
export function pointAlong(path: LngLat[], fraction: number): LngLat {
  const total = pathLengthM(path);
  let target = Math.max(0, Math.min(1, fraction)) * total;
  for (let i = 1; i < path.length; i++) {
    const seg = haversineM(path[i - 1], path[i]);
    if (target <= seg || i === path.length - 1) {
      const t = seg === 0 ? 0 : Math.min(1, target / seg);
      return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
    }
    target -= seg;
  }
  return path[path.length - 1];
}

/** Douglas–Peucker simplification in degrees (0.0005° ≈ 55 m). Keeps stored routes small for the live feed. */
export function simplify(path: LngLat[], tol = 0.0005): LngLat[] {
  if (path.length <= 2) return path;
  const keep = new Uint8Array(path.length); keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = path[s], [bx, by] = path[e];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = path[i];
      const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return path.filter((_, i) => keep[i]).map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))] as LngLat);
}

/** Closest point on a polyline to p, with the distance (m) and the distance along the path (m). */
export function nearestOnPath(p: LngLat, path: LngLat[]): { point: LngLat; distanceM: number; along: number; progress: number } {
  if (path.length === 0) return { point: p, distanceM: Infinity, along: 0, progress: 0 };
  if (path.length === 1) return { point: path[0], distanceM: haversineM(p, path[0]), along: 0, progress: 0 };
  const kx = Math.cos(rad(p[1])) * (R * Math.PI / 180), ky = R * Math.PI / 180;
  let best = Infinity, bestPt: LngLat = path[0], bestAlong = 0, cum = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    const seg = haversineM(a, b);
    if (d < best) { best = d; bestPt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; bestAlong = cum + t * seg; }
    cum += seg;
  }
  return { point: bestPt, distanceM: best, along: bestAlong, progress: cum ? bestAlong / cum : 0 };
}

/** Area of a ring (any winding, closed or open) in square metres, on a local equal-area projection. Good to well under 1% for areas up to a few hundred km. */
export function polygonAreaM2(ring: LngLat[]): number {
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  if (pts.length < 3) return 0;
  // Spherical polygon area (as used by GIS libraries): sum of (λ2-λ1)(2+sinφ1+sinφ2) * R²/2.
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1])));
  }
  return Math.abs((s * R * R) / 2);
}

export function centroidOf(pts: LngLat[]): LngLat {
  const n = pts.length || 1;
  return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
}

export function formatDistance(m: number) { return m < 1000 ? `${Math.round(m)} m` : m < 100_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`; }
export function formatArea(m2: number) { return m2 < 10_000 ? `${Math.round(m2)} m²` : m2 < 1_000_000 ? `${(m2 / 10_000).toFixed(1)} ha` : `${(m2 / 1_000_000).toFixed(m2 < 100_000_000 ? 2 : 0)} km²`; }
