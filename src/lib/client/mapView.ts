"use client";
import type { Map as MlMap, LngLatBoundsLike } from "maplibre-gl";

/**
 * One shared camera for every map in this browser tab (live map, control room, incident, zone and editor maps): centre,
 * zoom, bearing and pitch are kept in sessionStorage, so moving between pages keeps the view instead of jumping back to
 * the whole of Nigeria. A page that is about something specific (an incident, a zone, a trip) only moves the camera when
 * that place is not already in view at a similar zoom; then it flies there from the remembered view.
 */
export type MapCamera = { center: [number, number]; zoom: number; bearing: number; pitch: number };
const KEY = "sc-map-view";
const ok = (n: unknown, lo: number, hi: number) => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;

export function readMapView(): MapCamera | null {
  try {
    const j = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<MapCamera> | null;
    if (!j || !Array.isArray(j.center) || !ok(j.center[0], -180, 180) || !ok(j.center[1], -85, 85) || !ok(j.zoom, 0, 22)) return null;
    return { center: [j.center[0], j.center[1]], zoom: j.zoom!, bearing: ok(j.bearing, -360, 360) ? j.bearing! : 0, pitch: ok(j.pitch, 0, 85) ? j.pitch! : 0 };
  } catch { return null; }
}
export function writeMapView(c: MapCamera) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ center: [round(c.center[0], 6), round(c.center[1], 6)], zoom: round(c.zoom, 3), bearing: round(c.bearing, 1), pitch: round(c.pitch, 1) })); } catch { /* storage off */ }
}
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
export const cameraOf = (m: MlMap): MapCamera => { const c = m.getCenter(); return { center: [c.lng, c.lat], zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() }; };

/** Saves the camera after every move. Returns the detach function. */
export function persistMapView(m: MlMap): () => void {
  const save = () => writeMapView(cameraOf(m));
  m.on("moveend", save);
  return () => { m.off("moveend", save); };
}

/**
 * Pure decision used by focusOn (and the tests): move only when a target point is outside the current view, or the
 * target zoom differs from the current one by more than `zoomSlack`.
 */
export function needsMove(view: { west: number; south: number; east: number; north: number; zoom: number }, pts: [number, number][], targetZoom: number, zoomSlack = 1.5): boolean {
  if (!pts.length) return false;
  const inside = pts.every(([x, y]) => x >= view.west && x <= view.east && y >= view.south && y <= view.north);
  return !inside || Math.abs(view.zoom - targetZoom) > zoomSlack;
}

/** Shows `pts` (one point: zoom `pointZoom`; several: fit with padding) unless they are already in view at a similar zoom. */
export function focusOn(m: MlMap, pts: [number, number][], opts: { pointZoom?: number; padding?: number; maxZoom?: number; animate?: boolean } = {}): boolean {
  if (!pts.length) return false;
  const { pointZoom = 11, padding = 60, maxZoom = 12, animate = true } = opts;
  let target: { center: [number, number]; zoom: number } | null = null;
  if (pts.length === 1) target = { center: pts[0], zoom: pointZoom };
  else {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const b: LngLatBoundsLike = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
    const cam = m.cameraForBounds(b, { padding, maxZoom, bearing: m.getBearing() });
    if (cam?.center && cam.zoom != null) { const c = cam.center as { lng: number; lat: number } | [number, number]; target = { center: Array.isArray(c) ? c : [c.lng, c.lat], zoom: cam.zoom }; }
  }
  if (!target) return false;
  const bb = m.getBounds();
  if (!needsMove({ west: bb.getWest(), south: bb.getSouth(), east: bb.getEast(), north: bb.getNorth(), zoom: m.getZoom() }, pts, target.zoom)) return false;
  if (animate) m.flyTo({ center: target.center, zoom: target.zoom, bearing: m.getBearing(), pitch: m.getPitch(), duration: 1400, essential: true });
  else m.jumpTo({ center: target.center, zoom: target.zoom });
  return true;
}
