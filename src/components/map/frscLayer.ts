"use client";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import { frscLayer } from "@/lib/frsc/corridors";

const IDS = ["sc-frsc-band", "sc-frsc-line", "sc-frsc-label"];

/** FRSC critical corridors on a raw MapLibre map (the Live map). Soft blue band, dashed centre line, label along the road. */
export function addFrscLayers(m: MlMap, dark: boolean, before?: string) {
  if (!m.getSource("sc-frsc")) {
    m.addSource("sc-frsc", { type: "geojson", data: { type: "FeatureCollection", features: frscLayer().map((c) => ({ type: "Feature", geometry: { type: "LineString", coordinates: c.path }, properties: { id: c.id, name: c.name } })) } });
  } else (m.getSource("sc-frsc") as GeoJSONSource).setData({ type: "FeatureCollection", features: frscLayer().map((c) => ({ type: "Feature", geometry: { type: "LineString", coordinates: c.path }, properties: { id: c.id, name: c.name } })) });
  const b = before && m.getLayer(before) ? before : undefined;
  if (!m.getLayer("sc-frsc-band")) m.addLayer({ id: "sc-frsc-band", type: "line", source: "sc-frsc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#4C8DFF", "line-opacity": dark ? 0.16 : 0.12, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 7, 12, 26] } }, b);
  if (!m.getLayer("sc-frsc-line")) m.addLayer({ id: "sc-frsc-line", type: "line", source: "sc-frsc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#4C8DFF", "line-opacity": 0.75, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.4, 12, 3], "line-dasharray": [4, 2] } }, b);
  if (!m.getLayer("sc-frsc-label")) m.addLayer({ id: "sc-frsc-label", type: "symbol", source: "sc-frsc", minzoom: 5.5, layout: { "text-field": ["get", "name"], "text-size": 11, "text-font": ["Noto Sans Regular"], "symbol-placement": "line", "symbol-spacing": 420, "text-max-angle": 30, "text-optional": true }, paint: { "text-color": dark ? "#9DBEFF" : "#2357C6", "text-halo-color": dark ? "#07101F" : "#ffffff", "text-halo-width": 1.6 } }, b);
}

export function setFrscVisible(m: MlMap, on: boolean) {
  for (const id of IDS) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}
