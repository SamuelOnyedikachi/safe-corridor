/**
 * Map overlays as Query areas (pure; shared by browser and server and unit-tested): geofences, advisories, risk zones,
 * hotspot suggestions, route corridors (the route's path and buffer), park radii and place boundaries (states,
 * senatorial districts, LGAs, towns). Each one becomes an AreaInput with its real geometry: circles stay circles,
 * a corridor is its line with its own buffer, an advisory is the union of its areas, roads and points.
 */
import { simplify, type LngLat } from "@/lib/geo";
import { ADVISORY_LINE_M, ADVISORY_POINT_M } from "@/lib/geofence/core";
import { AREA_LIMITS, type AreaInput, type AreaPart } from "./geometry";

export const OVERLAY_TYPES = ["geofence", "advisory", "risk_zone", "hotspot", "corridor", "park", "boundary"] as const;
export type OverlayType = (typeof OVERLAY_TYPES)[number];
export type OverlayRef = { type: OverlayType; id: string };
export const isOverlayType = (x: unknown): x is OverlayType => typeof x === "string" && (OVERLAY_TYPES as readonly string[]).includes(x);
export const OVERLAY_LABEL: Record<OverlayType, string> = { geofence: "Geofence", advisory: "Advisory", risk_zone: "Risk zone", hotspot: "Hotspot", corridor: "Corridor", park: "Park", boundary: "Area" };
const BOUNDARY_LABEL: Record<string, string> = { state: "State", senatorial: "Senatorial district", lga: "LGA", town: "Town" };
// Advisory roads and points use the same widths as driver zone warnings (ADVISORY_LINE_M, ADVISORY_POINT_M).
export { ADVISORY_LINE_M, ADVISORY_POINT_M };

/** "Geofence: Okene–Lokoja night restriction", at most 80 characters (the area name limit). */
export function overlayTitle(type: OverlayType, name: string, level?: string | null): string {
  const kind = type === "boundary" ? BOUNDARY_LABEL[level ?? ""] ?? "Area" : OVERLAY_LABEL[type];
  const t = `${kind}: ${name.trim() || "Unnamed"}`;
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/** A ring small enough for an area (very detailed boundaries are simplified, keeping the shape). */
export function fitRing(ring: LngLat[], max: number = AREA_LIMITS.maxVertices): LngLat[] {
  let r = ring;
  const f = r[0], l = r[r.length - 1];
  if (f && l && f[0] === l[0] && f[1] === l[1]) r = r.slice(0, -1);
  for (let tol = 0.0002; r.length > max && tol < 1; tol *= 2) r = simplify(ring, tol);
  return r;
}

const withName = (parts: AreaPart[], name: string): AreaInput | null =>
  !parts.length ? null : parts.length === 1 ? { ...parts[0]!, name } as AreaInput : { kind: "multi", parts: parts.slice(0, AREA_LIMITS.maxParts), name };

export function geofenceArea(g: { name: string; shape: string; ring: LngLat[]; centerLon: number; centerLat: number; radiusM: number | null }): AreaInput | null {
  const name = overlayTitle("geofence", g.name);
  if (g.shape === "circle" && g.radiusM && g.radiusM > 0) return { kind: "circle", center: [g.centerLon, g.centerLat], radiusM: g.radiusM, name };
  const ring = fitRing(g.ring ?? []);
  return ring.length >= 3 ? { kind: "polygon", ring, name } : null;
}

type Geom = { type: string; coordinates: unknown };
/** An advisory's drawn shapes as one area: polygons as drawn, roads with ADVISORY_LINE_M either side, points as ADVISORY_POINT_M circles. */
export function advisoryArea(a: { title: string; shapes: { features?: { geometry?: Geom | null }[] } | null; centerLon: number; centerLat: number }): AreaInput | null {
  const parts: AreaPart[] = [];
  const add = (g: Geom) => {
    if (g.type === "Polygon") { const r = fitRing(((g.coordinates as LngLat[][])[0] ?? []), 500); if (r.length >= 3) parts.push({ kind: "polygon", ring: r }); }
    else if (g.type === "MultiPolygon") for (const poly of g.coordinates as LngLat[][][]) add({ type: "Polygon", coordinates: poly });
    else if (g.type === "LineString") { const p = g.coordinates as LngLat[]; if (p.length >= 2) parts.push({ kind: "line", path: p.length > 400 ? simplify(p, 0.0005) : p, bufferM: ADVISORY_LINE_M }); }
    else if (g.type === "MultiLineString") for (const l of g.coordinates as LngLat[][]) add({ type: "LineString", coordinates: l });
    else if (g.type === "Point") parts.push({ kind: "circle", center: g.coordinates as LngLat, radiusM: ADVISORY_POINT_M });
  };
  for (const f of a.shapes?.features ?? []) if (f?.geometry) add(f.geometry);
  if (!parts.length) parts.push({ kind: "circle", center: [a.centerLon, a.centerLat], radiusM: ADVISORY_POINT_M });
  return withName(parts, overlayTitle("advisory", a.title));
}

export function polygonArea(type: "risk_zone" | "hotspot", name: string, polygon: LngLat[]): AreaInput | null {
  const ring = fitRing(polygon ?? []);
  return ring.length >= 3 ? { kind: "polygon", ring, name: overlayTitle(type, name) } : null;
}

/** A route corridor: the route's own path with its own buffer (the distance the platform uses for deviation). */
export function corridorArea(r: { name: string; path: LngLat[]; bufferM: number }): AreaInput | null {
  let path = r.path ?? [];
  for (let tol = 0.0002; path.length > AREA_LIMITS.maxLinePoints && tol < 1; tol *= 2) path = simplify(r.path, tol);
  return path.length >= 2 ? { kind: "line", path, bufferM: r.bufferM || 1000, name: overlayTitle("corridor", r.name) } : null;
}

export function parkArea(p: { name: string; lon: number; lat: number; radiusM: number | null }): AreaInput {
  return { kind: "circle", center: [p.lon, p.lat], radiusM: Math.max(AREA_LIMITS.minRadiusM, p.radiusM || 300), name: overlayTitle("park", p.name) };
}

export function boundaryArea(b: { name: string; level: string; ring: LngLat[] }): AreaInput | null {
  const ring = fitRing(b.ring ?? []);
  return ring.length >= 3 ? { kind: "polygon", ring, name: overlayTitle("boundary", b.name, b.level) } : null;
}

/** Which overlay a click on a map layer means (layer id → overlay type); null for anything else. */
export function overlayForLayer(layerId: string, props: Record<string, unknown> | null | undefined): OverlayRef | null {
  const id = props?.id == null ? "" : String(props.id);
  const uuid = /^[0-9a-f-]{36}$/i.test(id);
  if (layerId.startsWith("sc-gf-") && uuid) return { type: "geofence", id };
  if (layerId.startsWith("sc-adv-") && uuid) return { type: "advisory", id }; // risk zones share this layer; the server tells them apart
  if (layerId.startsWith("sc-corridor-") && uuid) return { type: "risk_zone", id };
  if ((layerId === "sc-parks" || layerId === "sc-park-bldg" || layerId === "sc-parks-label") && uuid) return { type: "park", id };
  if ((layerId === "sc-routes" || layerId === "sc-route-line" || layerId === "sc-route-band") && uuid) return { type: "corridor", id };
  return null;
}
/** Overlay layers a Query-area click looks at, most specific first (park icons over zone fills over routes). */
export const OVERLAY_LAYERS = ["sc-parks", "sc-park-bldg", "sc-gf-icon", "sc-adv-icon", "sc-adv-pt", "sc-adv-road", "sc-gf-fill", "sc-adv-fill", "sc-corridor-fill", "sc-routes", "sc-route-line"];
