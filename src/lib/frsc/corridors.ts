/**
 * FRSC Main 11 Critical Corridors (Always Covered), snapped to the real roads through their towns
 * (corridors.json is built by scripts/build-frsc-corridors.ts). Safe for client and server.
 */
import { distanceToPath, type LngLat } from "@/lib/geo";
import DATA from "./corridors.json";
import { FRSC_CORRIDOR_LIST, corridorName } from "./list";

export type FrscCorridor = { key: string; n: number; name: string; towns: string[]; path: LngLat[]; lengthKm: number };

const byKey = new Map((DATA as unknown as { key: string; path: LngLat[]; lengthKm: number }[]).map((d) => [d.key, d]));
export const FRSC_CORRIDORS: FrscCorridor[] = FRSC_CORRIDOR_LIST.map((c) => {
  const d = byKey.get(c.key)!;
  return { key: c.key, n: c.n, name: corridorName(c.towns), towns: [...c.towns], path: d.path, lengthKm: d.lengthKm };
});

/** Within this distance of the corridor road a point counts as on it. */
export const FRSC_BUFFER_M = 3000;

export const frscCorridor = (key: string | null | undefined) => (key ? FRSC_CORRIDORS.find((c) => c.key === key) ?? null : null);

/** Cheap bounding-box reject before the per-segment distance. */
const boxes = FRSC_CORRIDORS.map((c) => {
  const xs = c.path.map((p) => p[0]), ys = c.path.map((p) => p[1]);
  return { key: c.key, minX: Math.min(...xs) - 0.05, maxX: Math.max(...xs) + 0.05, minY: Math.min(...ys) - 0.05, maxY: Math.max(...ys) + 0.05 };
});

/** The corridor this point is on (nearest within the buffer), or null. */
export function corridorAt(p: LngLat, bufferM = FRSC_BUFFER_M): FrscCorridor | null {
  let best: FrscCorridor | null = null, bestD = Infinity;
  for (const [i, c] of FRSC_CORRIDORS.entries()) {
    const b = boxes[i];
    if (p[0] < b.minX || p[0] > b.maxX || p[1] < b.minY || p[1] > b.maxY) continue;
    const d = distanceToPath(p, c.path).distanceM;
    if (d <= bufferM && d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** The corridor a route mostly runs along (at least 40% of its sampled points, or 60 km of it), or null. */
export function routeCorridor(path: LngLat[]): FrscCorridor | null {
  if (path.length < 2) return null;
  const step = Math.max(1, Math.floor(path.length / 60));
  const sample = path.filter((_, i) => i % step === 0);
  const hits = new Map<string, number>();
  for (const p of sample) { const c = corridorAt(p); if (c) hits.set(c.key, (hits.get(c.key) ?? 0) + 1); }
  let best: string | null = null, n = 0;
  for (const [k, v] of hits) if (v > n) { n = v; best = k; }
  return best && n / sample.length >= 0.4 ? frscCorridor(best) : best && n >= 6 ? frscCorridor(best) : null;
}

/** Map layer data (shared by the Live map, Control room and agency views). */
export const frscLayer = () => FRSC_CORRIDORS.map((c) => ({ id: c.key, name: `${c.n}. ${c.name} · Always covered`, path: c.path }));
