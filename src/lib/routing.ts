/**
 * Route ETA for short trips (family to traveller, rider to driver). Uses an OSRM server when OSRM_URL is set
 * (profile "foot" or "driving"); otherwise the company map route for driving; otherwise a road-factor estimate
 * from the straight line. Never stores the points it is given.
 */
import { haversineM, type LngLat } from "@/lib/geo";
import { route as companyRoute } from "@/lib/map/company";

export type TravelMode = "walk" | "drive";
export interface Eta { mode: TravelMode; minutes: number; distanceM: number; path: LngLat[]; source: "osrm" | "company" | "estimate" }

/** Walk when the trip is short, drive when it is not. */
export const WALK_MAX_M = 1_500;
const WALK_KPH = 4.8, DRIVE_KPH = 28;

export function estimateEta(from: LngLat, to: LngLat, mode?: TravelMode): Eta {
  const straight = haversineM(from, to);
  const m: TravelMode = mode ?? (straight * 1.3 <= WALK_MAX_M ? "walk" : "drive");
  const road = straight * (m === "walk" ? 1.25 : 1.35);
  return { mode: m, distanceM: Math.round(road), minutes: (road / 1000 / (m === "walk" ? WALK_KPH : DRIVE_KPH)) * 60, path: [from, to], source: "estimate" };
}

async function osrm(from: LngLat, to: LngLat, mode: TravelMode): Promise<Eta | null> {
  const base = (process.env.OSRM_URL ?? "").replace(/\/$/, "");
  if (!base) return null;
  try {
    const profile = mode === "walk" ? (process.env.OSRM_WALK_PROFILE || "foot") : (process.env.OSRM_DRIVE_PROFILE || "driving");
    const res = await fetch(`${base}/route/v1/${profile}/${from[0]},${from[1]};${to[0]},${to[1]}?overview=simplified&geometries=geojson`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!res.ok) return null;
    const j = await res.json() as { routes?: { distance: number; duration: number; geometry?: { coordinates?: LngLat[] } }[] };
    const r = j.routes?.[0];
    if (!r) return null;
    return { mode, distanceM: Math.round(r.distance), minutes: r.duration / 60, path: r.geometry?.coordinates?.length ? r.geometry.coordinates : [from, to], source: "osrm" };
  } catch { return null; }
}

/** Best available route ETA between two points; mode chosen by distance when not given. */
export async function routeEta(from: LngLat, to: LngLat, mode?: TravelMode): Promise<Eta> {
  const est = estimateEta(from, to, mode);
  const viaOsrm = await osrm(from, to, est.mode);
  if (viaOsrm) return viaOsrm;
  if (est.mode === "drive" && process.env.MAP_API_URL) {
    const r = await companyRoute([from, to]).catch(() => null);
    if (r && r.source === "company") return { mode: "drive", distanceM: Math.round(r.distanceKm * 1000), minutes: r.durationMin ?? (r.distanceKm / DRIVE_KPH) * 60, path: r.path, source: "company" };
  }
  return est;
}
