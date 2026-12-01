import { pathLengthM, simplify, type LngLat } from "@/lib/geo";

/** Server-side client for the separate company map API (CISTECH Map), reached only over HTTP. */
const base = () => (process.env.MAP_API_URL ?? "").replace(/\/$/, "");
const key = () => process.env.MAP_API_KEY ?? "";
const hdrs = () => ({ "X-API-Key": key(), "User-Agent": "SafeCorridor/0.1" });

let health = { ok: true, failures: 0, checkedAt: 0 };
export const mapHealth = () => health;
function mark(ok: boolean) { health = { ok: ok || health.failures + 1 < 3, failures: ok ? 0 : health.failures + 1, checkedAt: Date.now() }; }

export async function companyFetch(path: string, init?: RequestInit & { timeoutMs?: number }) {
  if (!base()) throw new Error("MAP_API_URL not set");
  try {
    const res = await fetch(base() + path, { ...init, headers: { ...hdrs(), ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(init?.timeoutMs ?? 8000), cache: "no-store" });
    mark(res.ok);
    return res;
  } catch (e) { mark(false); throw e; }
}

export async function fetchStyle(): Promise<{ style: Record<string, unknown>; provider: "company" | "osm-public" }> {
  const styleUrl = process.env.MAP_STYLE_URL || (base() ? base() + "/api/maplibre-style" : "");
  if (styleUrl) {
    try {
      const res = await fetch(styleUrl, { headers: hdrs(), signal: AbortSignal.timeout(6000), cache: "no-store" });
      mark(res.ok);
      if (res.ok) return { style: await res.json(), provider: "company" };
    } catch { mark(false); }
  }
  const fb = process.env.MAP_FALLBACK_STYLE_URL || "https://tiles.openfreemap.org/styles/liberty";
  const res = await fetch(fb, { signal: AbortSignal.timeout(6000), cache: "no-store" });
  if (!res.ok) throw new Error("No map style reachable");
  return { style: await res.json(), provider: "osm-public" };
}

export interface RouteResult { path: LngLat[]; distanceKm: number; durationMin: number | null; source: "company" | "straight-line" }

/** Driving route through the company map; falls back to a straight line between stops. */
export async function route(stops: LngLat[]): Promise<RouteResult> {
  const a = stops[0], b = stops[stops.length - 1];
  try {
    const res = await companyFetch(`/api/route?from_lat=${a[1]}&from_lon=${a[0]}&to_lat=${b[1]}&to_lon=${b[0]}`);
    if (res.ok) {
      const j = await res.json() as { geometry?: { coordinates?: LngLat[] }; distance_km?: number; duration_min?: number; properties?: { note?: string } };
      const coords = j.geometry?.coordinates;
      if (coords && coords.length > 2) return { path: simplify(coords), distanceKm: j.distance_km ?? pathLengthM(coords) / 1000, durationMin: j.duration_min ?? null, source: "company" };
    }
  } catch { /* fall through */ }
  return { path: stops, distanceKm: Math.round(pathLengthM(stops) / 100) / 10, durationMin: null, source: "straight-line" };
}

export async function search(q: string) {
  const res = await companyFetch(`/api/search?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const j = await res.json() as { results?: { name: string; type: string; lat: number; lon: number }[] };
  return j.results ?? [];
}
