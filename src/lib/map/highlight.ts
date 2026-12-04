/**
 * A quiet selection/hover ring: a thin, low-opacity stroke just larger than the icon, no fill worth noticing,
 * and no pulse. Used for Query area picks and the selected vehicle on the live map, in Day and Night.
 */
import type { FilterSpecification, Map as MlMap } from "maplibre-gl";

export const HL_STROKE_WIDTH = 1;
export const HL_STROKE_OPACITY = 0.4;
export const HL_FILL_OPACITY = 0.04;
export const HL_COLOR = "#3DDC97";
export const HL_FADE_MS = 180;

/** Types already drawn by the live or control map — Query area must not add a second marker for these. */
export const HOST_MAP_TYPES = new Set([
  "trip", "driver", "passenger", "private", "ambulance", "park", "incident", "alert", "advisory",
]);

export function needsQueryMarker(type: string | null | undefined): boolean {
  return !!type && !HOST_MAP_TYPES.has(type);
}

/** Vehicle-like items: highlight by selecting the existing vehicle (sc-veh-sel), not a new ring on top. */
export const HOST_VEHICLE_TYPES = new Set(["trip", "driver", "passenger", "private", "ambulance"]);

export function hostVehicleId(it: { type: string; id: string; tripId?: string | null } | null): string | null {
  if (!it || !HOST_VEHICLE_TYPES.has(it.type)) return null;
  return (it.type === "driver" || it.type === "passenger") ? (it.tripId ?? null) : it.id;
}

const radiusFor = (kind: "park" | "landmark" | "vehicle") =>
  kind === "park"
    ? (["interpolate", ["linear"], ["zoom"], 5, 6, 12, 8] as const)
    : kind === "landmark"
      ? (["interpolate", ["linear"], ["zoom"], 5, 12, 14, 16] as const)
      : (["interpolate", ["linear"], ["zoom"], 5, 10, 12, 15] as const);

/** Paint for a subtle ring. `color` may be a literal or a MapLibre expression. */
export function highlightPaint(opts?: { color?: unknown; kind?: "park" | "landmark" | "vehicle" }): Record<string, unknown> {
  const color = opts?.color ?? ["coalesce", ["get", "color"], HL_COLOR];
  const kind = opts?.kind;
  const radius = kind
    ? radiusFor(kind)
    : ["match", ["get", "kind"], "park", radiusFor("park"), "landmark", radiusFor("landmark"), radiusFor("vehicle")];
  return {
    "circle-radius": radius,
    "circle-color": color,
    "circle-opacity": HL_FILL_OPACITY,
    "circle-stroke-color": color,
    "circle-stroke-width": HL_STROKE_WIDTH,
    "circle-stroke-opacity": HL_STROKE_OPACITY,
  };
}

export function addHighlightLayer(map: MlMap, opts: { id: string; source: string; filter?: FilterSpecification }) {
  if (map.getLayer(opts.id)) return;
  map.addLayer({
    id: opts.id,
    type: "circle",
    source: opts.source,
    ...(opts.filter ? { filter: opts.filter } : {}),
    paint: highlightPaint() as never,
  });
}

/** One soft fade-in when the highlighted feature changes. Never loops or pulses. */
export function fadeInHighlight(map: MlMap, layerId: string, ms = HL_FADE_MS) {
  if (!map.getLayer(layerId)) return;
  const t0 = performance.now();
  const step = (t: number) => {
    if (!map.getLayer(layerId)) return;
    const k = Math.min(1, (t - t0) / ms);
    const e = k * (2 - k);
    map.setPaintProperty(layerId, "circle-stroke-opacity", e * HL_STROKE_OPACITY);
    map.setPaintProperty(layerId, "circle-opacity", e * HL_FILL_OPACITY);
    if (k < 1) requestAnimationFrame(step);
  };
  map.setPaintProperty(layerId, "circle-stroke-opacity", 0);
  map.setPaintProperty(layerId, "circle-opacity", 0);
  requestAnimationFrame(step);
}
