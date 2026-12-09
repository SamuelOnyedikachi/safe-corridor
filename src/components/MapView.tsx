"use client";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, GeoJSONSource, MapMouseEvent, MapLayerMouseEvent, ErrorEvent } from "maplibre-gl";
import type { MapClientConfig } from "@/lib/map/config";
import { useMapPrefs } from "@/lib/client/mapStyle";
import type { MapStyle, MarkerStyle } from "@/lib/theme";
import { chevronIcon, ensureVehicleImages, kindKey, mapVehicleIconId, mapVehicleLabel, AMBULANCE_ICON_ID } from "@/components/live/icons";
import { ensureEntityImages, entityImageId, isEntityIconKind } from "@/lib/map/entityIcons";
import { isLandmarkKind } from "@/lib/landmarkKinds";
import { addLandmarkSymbolLayer } from "@/lib/map/landmarkSymbols";
import { attachHoverSink, MAPVIEW_HOVER_LAYERS, registerHoverSource, resolveMapViewFeature, type HoverTip } from "@/lib/map/hover";
import MapHoverCard from "@/components/map/MapHoverCard";
import { CisAttributionControl } from "@/lib/client/mapAttribution";
import { focusOn, persistMapView, readMapView } from "@/lib/client/mapView";
import { clampDur, moving, plan, step, type DriveState } from "@/lib/map/drive";
import { layoutVehicles, projectorFromMap, clusterFeatures, leaderFeatures, clusterFromProps, clusterCamera, clusterCirclePaint, clusterLabelLayout, leaderLinePaint } from "@/lib/map/vehicleLayout";

export type LngLat = [number, number];
export type VehicleState = "ok" | "warn" | "alert" | "stale";
export interface MapVehicleHover { plate?: string; code?: string; operator?: string; route?: string; origin?: string; destination?: string; status?: string; speedKph?: number | null; lastFixAt?: string | null; private?: boolean }
export interface MapVehicle { id: string; label: string; lon: number; lat: number; /** The vehicle's route line, so it can drive along the road between updates (needs `glide`). */ path?: LngLat[]; heading: number | null; state: VehicleState; tripId?: string; kind?: string; hover?: MapVehicleHover }
export interface MapRoute { id: string; path: LngLat[]; highlight?: boolean; title?: string }
export interface MapCorridor { id: string; name: string; severity: "low" | "medium" | "high"; polygon: LngLat[] }
export interface MapLine { id: string; path: LngLat[]; color: string; width?: number; dashed?: boolean; opacity?: number; title?: string; kicker?: string }
export interface MapData {
  vehicles?: MapVehicle[]; routes?: MapRoute[]; corridors?: MapCorridor[]; draft?: LngLat[];
  points?: { id: string; lon: number; lat: number; label: string; kind: "park" | "incident" | "me" | "landmark" | "replay" | "nearby" | "ambulance" | "advisory" | "alert"; color?: string; lmKind?: string; sel?: boolean; severity?: string; at?: string; plate?: string; operator?: string; state?: string; lga?: string; distanceM?: number }[];
  /** Advisory shapes (GeoJSON with a `color` property on each feature). */
  shapes?: GeoJSON.FeatureCollection;
  /** Free lines, e.g. a replayed trail and its deviation segments. */
  lines?: MapLine[];
  /** FRSC critical corridors (always covered): a soft blue road band with a label along the line. */
  frsc?: { id: string; name: string; path: LngLat[] }[];
}

if (typeof window !== "undefined") maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const COLORS: Record<VehicleState, string> = { ok: "#1FA45B", warn: "#F2A93B", alert: "#E5484D", stale: "#6B7280" };
const SEV: Record<string, string> = { low: "#F2A93B", medium: "#F28C3B", high: "#E5484D" };
/** Realistic markers reuse the live map's top-down vehicle icons, coloured by state. */
const REAL_COLOR: Record<VehicleState, string> = { ok: "on_route", warn: "warn", alert: "alert", stale: "stale" };


const CIRCLE_POINT_FILTER: maplibregl.FilterSpecification = ["==", ["get", "kind"], "me"];

function vehicleIcons(v: MapVehicle) {
  const priv = !!v.hover?.private;
  const kind = priv ? "car" : (v.kind ?? "bus");
  const real = priv || kind === "ambulance"
    ? mapVehicleIconId({ private: priv, kind, state: v.state, status: v.hover?.status })
    : `veh-${kindKey(kind)}-${REAL_COLOR[v.state]}`;
  const icon = priv || kind === "ambulance" ? real : "chev-" + v.state;
  const label = priv ? mapVehicleLabel({ private: true, plate: v.hover?.plate, code: v.hover?.code }) : v.label;
  return { icon, real, label };
}

function pointIcon(p: { kind: string; color?: string }): string | undefined {
  if (p.kind === "ambulance") return AMBULANCE_ICON_ID;
  if (p.kind === "advisory") return entityImageId("advisory", p.color);
  if (isEntityIconKind(p.kind)) return entityImageId(p.kind, p.color);
  return undefined;
}

function chevron(color: string, size = 44) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d")!; const m = size / 2;
  g.translate(m, m);
  g.beginPath(); g.moveTo(0, -m * 0.8); g.lineTo(m * 0.62, m * 0.62); g.lineTo(0, m * 0.3); g.lineTo(-m * 0.62, m * 0.62); g.closePath();
  g.fillStyle = color; g.strokeStyle = "#0B1426"; g.lineWidth = 3; g.lineJoin = "round"; g.stroke(); g.fill();
  return { width: size, height: size, data: new Uint8Array(g.getImageData(0, 0, size, size).data.buffer) };
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

function toGeo(d: MapData) {
  return {
    vehicles: fc((d.vehicles ?? []).map((v) => {
      const ic = vehicleIcons(v);
      return { type: "Feature" as const, id: undefined, geometry: { type: "Point" as const, coordinates: [v.lon, v.lat] }, properties: { id: v.id, label: ic.label, heading: v.heading ?? 0, icon: ic.icon, real: ic.real, state: v.state, tripId: v.tripId ?? "", kind: v.kind ?? "bus", plate: v.hover?.plate ?? v.label, code: v.hover?.code ?? "", operator: v.hover?.operator ?? "", route: v.hover?.route ?? "", origin: v.hover?.origin ?? "", destination: v.hover?.destination ?? "", status: v.hover?.status ?? "", speedKph: v.hover?.speedKph ?? "", lastFixAt: v.hover?.lastFixAt ?? "", private: v.hover?.private ? 1 : 0 } };
    })),
    routes: fc((d.routes ?? []).map((r) => ({ type: "Feature", geometry: { type: "LineString", coordinates: r.path }, properties: { id: r.id, hl: r.highlight ? 1 : 0, title: r.title ?? "" } }))),
    corridors: fc((d.corridors ?? []).filter((c) => c.polygon.length >= 3).map((c) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...c.polygon, c.polygon[0]]] }, properties: { id: c.id, name: c.name, color: SEV[c.severity], severity: c.severity } }))),
    draft: fc(d.draft && d.draft.length ? [
      { type: "Feature", geometry: { type: "LineString", coordinates: d.draft.length > 2 ? [...d.draft, d.draft[0]] : d.draft }, properties: {} },
      ...d.draft.map((p) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: p }, properties: {} })),
    ] : []),
    shapes: d.shapes ?? fc([]),
    frsc: fc((d.frsc ?? []).filter((c) => c.path.length >= 2).map((c) => ({ type: "Feature", geometry: { type: "LineString", coordinates: c.path }, properties: { id: c.id, name: c.name } }))),
    lines: fc((d.lines ?? []).filter((l) => l.path.length >= 2).map((l) => ({ type: "Feature", geometry: { type: "LineString", coordinates: l.path }, properties: { id: l.id, color: l.color, width: l.width ?? 3, dashed: l.dashed ? 1 : 0, opacity: l.opacity ?? 0.95, title: l.title ?? "", kicker: l.kicker ?? "" } }))),
    points: fc((d.points ?? []).map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { id: p.id, label: p.label, kind: p.kind, ...(pointIcon(p) ? { icon: pointIcon(p) } : {}), ...(p.color ? { color: p.color } : {}), ...(p.kind === "landmark" ? { lmKind: isLandmarkKind(p.lmKind) ? p.lmKind : "other", sel: p.sel ? 1 : 0 } : {}), ...(p.severity ? { severity: p.severity } : {}), ...(p.at ? { at: p.at } : {}), ...(p.plate ? { plate: p.plate } : {}), ...(p.operator ? { operator: p.operator } : {}), ...(p.state ? { state: p.state } : {}), ...(p.lga ? { lga: p.lga } : {}), ...(p.distanceM != null ? { distanceM: p.distanceM } : {}) } }))),
  };
}


function paintVehicles(m: MlMap, d: MapData) {
  if (!m.getSource("sc-vehicles")) return;
  const parks = (d.points ?? []).filter((p) => p.kind === "park").map((p) => ({ id: p.id, lon: p.lon, lat: p.lat }));
  const raw = d.vehicles ?? [];
  const laid = layoutVehicles(projectorFromMap(m), raw.map((v) => ({
    id: v.id, lon: v.lon, lat: v.lat, state: v.state, status: v.hover?.status,
    atPark: v.hover?.status === "boarding" || v.hover?.status === "arrived",
    kind: v.kind === "ambulance" ? "ambulance" as const : "vehicle" as const,
  })), parks);
  const byId = new Map(laid.vehicles.map((x) => [x.id, x]));
  const shifted: MapData = { ...d, vehicles: raw.map((v) => { const pl = byId.get(v.id); return pl ? { ...v, lon: pl.lon, lat: pl.lat } : v; }) };
  (m.getSource("sc-vehicles") as GeoJSONSource).setData(toGeo(shifted).vehicles);
  (m.getSource("sc-vehicles-clusters") as GeoJSONSource | undefined)?.setData(fc(clusterFeatures(laid.clusters)));
  (m.getSource("sc-vehicles-leaders") as GeoJSONSource | undefined)?.setData(fc(leaderFeatures(laid.leaders)));
}

export default function MapView({
  config, data, variant, style: styleProp, markers: markersProp, center = [6.2, 7.9], zoom = 5.6, onVehicleClick, onMapClick, fitTo, className = "", showToggle = true, showNav = true, onReady, noteTop = 12, persistView = true, glide = false,
}: {
  /** Vehicles drive (follow the road, or glide) to each new position instead of jumping. Only vehicles in view are animated. */
  glide?: boolean;
  /** Start from (and keep) the tab's shared map view, so moving between map pages keeps the same place and zoom. */
  persistView?: boolean;
  /** Distance of the map-provider note from the top (px), so it clears a page's own top strip. */
  noteTop?: number;
  /** Called after every style load (including the OSM fallback), so tools can (re)add their own layers. */
  onReady?: (m: MlMap) => void;
  config: MapClientConfig; data: MapData;
  /** Fixed look; when omitted the map follows the site-wide map style (Night / Day / OSM), which also sets the site theme. */
  variant?: "dark" | "light"; style?: MapStyle;
  /** symbol = coloured chevrons and dots; realistic = vehicle icons and park buildings. Defaults to the user's choice. */
  markers?: MarkerStyle;
  center?: LngLat; zoom?: number;
  onVehicleClick?: (id: string) => void; onMapClick?: (p: LngLat) => void; fitTo?: LngLat[] | null; className?: string; showToggle?: boolean;
  /** When false, the page supplies its own zoom / locate / home / fullscreen stack (see MapChrome). Attribution is always added. */
  showNav?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const gEl = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);
  const dataRef = useRef(data); dataRef.current = data;
  // Driving between updates (browser only): per-vehicle state, the animation frame and when data last changed.
  const driveRef = useRef(new Map<string, DriveState>());
  const driveRaf = useRef(0);
  const lastDataAt = useRef(0);
  const shownRef = useRef<() => MapData>(() => dataRef.current);
  shownRef.current = () => {
    const d = dataRef.current;
    if (!glide) return d;
    return { ...d, vehicles: (d.vehicles ?? []).map((v) => { const s = driveRef.current.get(v.id); return s ? { ...v, lon: s.shown[0], lat: s.shown[1], heading: s.heading ?? v.heading } : v; }) };
  };
  const fitRef = useRef(fitTo); fitRef.current = fitTo;
  const cbRef = useRef({ onVehicleClick, onMapClick, onReady }); cbRef.current = { onVehicleClick, onMapClick, onReady };
  const [provider, setProvider] = useState<"company" | "osm-public" | "google">("company");
  const [note, setNote] = useState<string | null>(null);
  const prefs = useMapPrefs();
  const eff: MapStyle = styleProp ?? variant ?? prefs.style;
  const tone: "dark" | "light" = eff === "dark" ? "dark" : "light";
  const markers: MarkerStyle = markersProp ?? prefs.markers;
  const markersRef = useRef(markers); markersRef.current = markers;
  const styleUrl = eff === "osm" ? config.fallbackStyleUrl : `${config.styleUrl}?variant=${tone}`;

  useEffect(() => {
    if (!el.current) return;
    let fellBack = false, styled = false; // styled: a style has loaded, so later tile errors are not a reason to switch maps
    // Start where the last map in this tab was (no flash of the default view); a page about one place moves from there.
    const saved = persistView ? readMapView() : null;
    const first = fitRef.current;
    const m = new maplibregl.Map({
      container: el.current, style: styleUrl, attributionControl: false,
      ...(saved ? { center: saved.center, zoom: saved.zoom, bearing: saved.bearing, pitch: saved.pitch } : { center, zoom }),
      // Rotate with right-drag or Ctrl+drag (two-finger twist on touch); tilt comes with it. Vehicle arrows use map-aligned rotation.
      dragRotate: true, pitchWithRotate: true, touchPitch: true, maxPitch: 60, maxBounds: [[-1, 1.5], [18, 16]],
    });
    map.current = m;
    if (!saved && first?.length) focusOn(m, first, { animate: false });
    const detachView = persistView ? persistMapView(m) : () => {};
    const detachHover = attachHoverSink(m, setHoverTip);
    if (showNav) m.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "bottom-right");
    m.addControl(new CisAttributionControl(), "bottom-right");
    const fallback = () => {
      if (fellBack) return; fellBack = true;
      setProvider("osm-public"); setNote("Map unreachable. Showing OpenStreetMap.");
      m.setStyle(config.fallbackStyleUrl);
    };
    const timer = setTimeout(() => { if (!styled) fallback(); }, 9000);
    m.on("error", (e: ErrorEvent) => { const msg = String(e.error?.message ?? ""); if (!styled && /style|fetch|Failed/i.test(msg)) fallback(); });
    m.on("style.load", () => {
      styled = true; clearTimeout(timer);
      const hdr = (m.getStyle() as { metadata?: Record<string, string> }).metadata;
      if (hdr?.["sc:provider"] === "osm-public") { setProvider("osm-public"); setNote("Map unreachable. Showing OpenStreetMap."); }
      for (const s of ["ok", "warn", "alert", "stale"] as VehicleState[]) if (!m.hasImage("chev-" + s)) m.addImage("chev-" + s, chevron(COLORS[s]), { pixelRatio: 2 });
      ensureVehicleImages(m);
      ensureEntityImages(m, { dark: tone === "dark" });
      if (!m.hasImage("sc-chev-hover")) m.addImage("sc-chev-hover", tone === "dark" ? chevronIcon("#E8EEF6", "rgba(7,16,31,.6)") : chevronIcon("#14213A", "rgba(255,255,255,.75)"), { pixelRatio: 2 });
      const real = markersRef.current === "realistic";
      const g = toGeo(dataRef.current);
      const src = (id: string, d: GeoJSON.FeatureCollection) => m.addSource(id, { type: "geojson", data: d });
      src("sc-shapes", g.shapes); src("sc-frsc", g.frsc); src("sc-lines", g.lines); src("sc-corridors", g.corridors); src("sc-routes", g.routes); src("sc-draft", g.draft); src("sc-points", g.points); src("sc-vehicles", g.vehicles); src("sc-vehicles-leaders", fc([])); src("sc-vehicles-clusters", fc([]));
      m.addLayer({ id: "sc-frsc-band", type: "line", source: "sc-frsc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#4C8DFF", "line-opacity": tone === "dark" ? 0.16 : 0.12, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 7, 12, 26] } });
      m.addLayer({ id: "sc-frsc-line", type: "line", source: "sc-frsc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#4C8DFF", "line-opacity": 0.75, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.4, 12, 3], "line-dasharray": [4, 2] } });
      m.addLayer({ id: "sc-frsc-label", type: "symbol", source: "sc-frsc", minzoom: 5.5, layout: { "text-field": ["get", "name"], "text-size": 11, "text-font": ["Noto Sans Regular"], "symbol-placement": "line", "symbol-spacing": 420, "text-max-angle": 30, "text-optional": true }, paint: { "text-color": tone === "dark" ? "#9DBEFF" : "#2357C6", "text-halo-color": tone === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.6 } });
      m.addLayer({ id: "sc-corridor-fill", type: "fill", source: "sc-corridors", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.14 } });
      m.addLayer({ id: "sc-corridor-line", type: "line", source: "sc-corridors", paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [3, 2] } });
      m.addLayer({ id: "sc-corridor-label", type: "symbol", source: "sc-corridors", layout: { "text-field": ["get", "name"], "text-size": 11, "text-font": ["Noto Sans Regular"], "symbol-placement": "point" }, paint: { "text-color": "#F2A93B", "text-halo-color": tone === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.5 } });
      m.addLayer({ id: "sc-shape-fill", type: "fill", source: "sc-shapes", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["coalesce", ["get", "color"], "#F59E3B"], "fill-opacity": 0.1 } });
      m.addLayer({ id: "sc-shape-line", type: "line", source: "sc-shapes", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["coalesce", ["get", "color"], "#F59E3B"], "line-width": ["case", ["==", ["geometry-type"], "LineString"], 4, 1] } });
      m.addLayer({ id: "sc-shape-pt", type: "circle", source: "sc-shapes", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": ["coalesce", ["get", "color"], "#F59E3B"], "circle-stroke-color": "#0B1426", "circle-stroke-width": 2 } });
      m.addLayer({ id: "sc-route-band", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1FA45B", "line-opacity": ["case", ["==", ["get", "hl"], 1], 0.28, 0.1], "line-width": ["interpolate", ["linear"], ["zoom"], 5, 6, 12, 22] } });
      m.addLayer({ id: "sc-route-line", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1FA45B", "line-opacity": ["case", ["==", ["get", "hl"], 1], 1, 0.45], "line-width": ["case", ["==", ["get", "hl"], 1], 3, 1.5] } });
      m.addLayer({ id: "sc-lines", type: "line", source: "sc-lines", filter: ["==", ["get", "dashed"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "opacity"] } });
      m.addLayer({ id: "sc-lines-dash", type: "line", source: "sc-lines", filter: ["==", ["get", "dashed"], 1], paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "opacity"], "line-dasharray": [1.5, 1.5] } });
      m.addLayer({ id: "sc-draft-line", type: "line", source: "sc-draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#F2A93B", "line-width": 2 } });
      m.addLayer({ id: "sc-draft-pt", type: "circle", source: "sc-draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#F2A93B", "circle-stroke-color": "#0B1426", "circle-stroke-width": 2 } });
      m.addLayer({ id: "sc-points", type: "circle", source: "sc-points", filter: CIRCLE_POINT_FILTER, paint: { "circle-radius": 6, "circle-color": "#3B82F6", "circle-stroke-color": "#fff", "circle-stroke-width": 2, "circle-opacity": 0.95 } });
      m.addLayer({ id: "sc-pt-icons", type: "symbol", source: "sc-points", filter: ["in", ["get", "kind"], ["literal", ["incident", "alert", "advisory", "nearby", "replay"]]], layout: { "icon-image": ["get", "icon"], "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.7, 10, 0.9, 14, 1.05] } });
      m.addLayer({ id: "sc-pt-amb", type: "symbol", source: "sc-points", filter: ["==", ["get", "kind"], "ambulance"], layout: { "icon-image": ["get", "icon"], "icon-rotate": ["coalesce", ["get", "heading"], 0], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.75, 12, 1.15] } });
      m.addLayer({ id: "sc-point-labels", type: "symbol", source: "sc-points", filter: ["in", ["get", "kind"], ["literal", ["park", "ambulance"]]], minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, 1.35], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": tone === "dark" ? "#F4F6F8" : "#14213A", "text-halo-color": tone === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.4 } });
      addLandmarkSymbolLayer(m, { id: "sc-lm", source: "sc-points", dark: tone === "dark", filter: ["==", ["get", "kind"], "landmark"] });
      m.addLayer({ id: "sc-park-bldg", type: "symbol", source: "sc-points", filter: ["==", ["get", "kind"], "park"], layout: { "icon-image": "sc-park-bldg", "icon-allow-overlap": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.55, 10, 0.85, 14, 1.1] } });
      m.addLayer({ id: "sc-vehicles-leaders", type: "line", source: "sc-vehicles-leaders", paint: leaderLinePaint as never });
      m.addLayer({ id: "sc-vehicles", type: "symbol", source: "sc-vehicles", layout: { "icon-image": real ? ["get", "real"] : ["get", "icon"], "icon-rotate": ["get", "heading"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.8, 12, 1.2] } });
      m.addLayer({ id: "sc-vehicle-labels", type: "symbol", source: "sc-vehicles", minzoom: 7, layout: { "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, 1.6], "text-font": ["Noto Sans Regular"], "text-optional": true, "text-allow-overlap": false, "text-padding": 4 }, paint: { "text-color": tone === "dark" ? "#F4F6F8" : "#14213A", "text-halo-color": tone === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.5 } });
      m.addLayer({ id: "sc-vehicles-clusters", type: "circle", source: "sc-vehicles-clusters", paint: clusterCirclePaint as never });
      m.addLayer({ id: "sc-vehicles-cluster-label", type: "symbol", source: "sc-vehicles-clusters", layout: { ...clusterLabelLayout, "text-font": ["Noto Sans Regular"] } as never, paint: { "text-color": "#0B1426" } });
      // Tiny 1px heading chevron for the vehicle under the pointer, placed ahead of it and rotated with it.
      m.addLayer({ id: "sc-veh-hover", type: "symbol", source: "sc-vehicles", filter: ["==", ["get", "id"], "__none__"], layout: { "icon-image": "sc-chev-hover", "icon-rotate": ["get", "heading"], "icon-rotation-alignment": "map", "icon-offset": [0, -24], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.85, 12, 1.1] } });
      registerHoverSource(m, "mapview", MAPVIEW_HOVER_LAYERS, resolveMapViewFeature);
      paintVehicles(m, dataRef.current);
    });
    m.on("style.load", () => cbRef.current.onReady?.(m));
    m.on("click", "sc-vehicles-clusters", (e: MapLayerMouseEvent) => {
      const f0 = e.features?.[0]; const p = (f0?.properties ?? {}) as Record<string, unknown>;
      const cam = clusterFromProps(p);
      if (!cam || !f0 || f0.geometry.type !== "Point") return;
      const [lon, lat] = f0.geometry.coordinates as [number, number];
      const view = clusterCamera({ ...cam, lon, lat }, m.getZoom());
      if ("bounds" in view) m.fitBounds(view.bounds, { padding: 80, maxZoom: 16, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
      else m.easeTo({ center: view.center, zoom: view.zoom, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
    });
    m.on("mouseenter", "sc-vehicles-clusters", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mouseleave", "sc-vehicles-clusters", () => { m.getCanvas().style.cursor = ""; });
    m.on("click", "sc-vehicles", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id) cbRef.current.onVehicleClick?.(String(id)); });
    m.on("mouseenter", "sc-vehicles", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mousemove", "sc-vehicles", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id && m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], String(id)]); });
    m.on("mouseleave", "sc-vehicles", () => { m.getCanvas().style.cursor = ""; if (m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], "__none__"]); });
    m.on("click", (e: MapMouseEvent) => cbRef.current.onMapClick?.([e.lngLat.lng, e.lngLat.lat]));
    let layoutRaf = 0;
    const relayout = () => { if (layoutRaf) return; layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; if (m.getSource("sc-vehicles")) paintVehicles(m, shownRef.current()); }); };
    m.on("move", relayout); m.on("zoom", relayout); m.on("rotate", relayout);
    return () => { cancelAnimationFrame(layoutRaf); clearTimeout(timer); detachView(); detachHover(); m.remove(); map.current = null; setHoverTip(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl, tone]);

  // Marker style switch without rebuilding the map.
  useEffect(() => {
    const m = map.current; if (!m || !m.getLayer("sc-vehicles")) return;
    const real = markers === "realistic";
    m.setLayoutProperty("sc-vehicles", "icon-image", real ? ["get", "real"] : ["get", "icon"]);
    if (m.getLayer("sc-park-bldg")) m.setLayoutProperty("sc-park-bldg", "visibility", "visible");
    if (m.getLayer("sc-points")) m.setFilter("sc-points", CIRCLE_POINT_FILTER);
  }, [markers]);

  /** New vehicle positions arrived: plan each vehicle's drive and start the frame loop. */
  const retargetDrive = (m: MlMap, d: MapData) => {
    const now = performance.now();
    const dur = clampDur(lastDataAt.current ? now - lastDataAt.current : null);
    const next = new Map<string, DriveState>();
    let changed = false;
    for (const v of d.vehicles ?? []) {
      const prev = driveRef.current.get(v.id);
      // The page re-renders for other reasons too: a vehicle whose position did not change keeps driving where it was.
      if (prev && prev.to[0] === v.lon && prev.to[1] === v.lat) { next.set(v.id, prev); continue; }
      changed = true;
      next.set(v.id, plan(prev, { id: v.id, lon: v.lon, lat: v.lat, path: v.path }, now, dur));
    }
    if (changed) lastDataAt.current = now;
    driveRef.current = next;
    paintVehicles(m, shownRef.current());
    if (changed) startDrive(m);
  };
  const startDrive = (m: MlMap) => {
    if (driveRaf.current) return;
    let last = 0;
    const frame = (ts: number) => {
      driveRaf.current = 0;
      if (document.visibilityState !== "visible" || !map.current || !glideRef.current) return; // paused in a background tab or during replay
      if (ts - last < 40) { driveRaf.current = requestAnimationFrame(frame); return; } // about 25 frames a second
      last = ts;
      const now = performance.now();
      const b = m.getBounds(), zoomedOut = m.getZoom() < 5.5;
      const padX = (b.getEast() - b.getWest()) * 0.15, padY = (b.getNorth() - b.getSouth()) * 0.15;
      let any = false;
      for (const s of driveRef.current.values()) {
        if (!moving(s, now)) { s.shown = s.to; continue; }
        const inView = !zoomedOut && s.to[0] > b.getWest() - padX && s.to[0] < b.getEast() + padX && s.to[1] > b.getSouth() - padY && s.to[1] < b.getNorth() + padY;
        if (!inView) { s.shown = s.to; continue; } // off screen or far zoomed out: no animation, just the latest place
        if (!step(s, now)) any = true;
      }
      paintVehicles(m, shownRef.current());
      if (any) driveRaf.current = requestAnimationFrame(frame);
    };
    driveRaf.current = requestAnimationFrame(frame);
  };
  const glideRef = useRef(glide); glideRef.current = glide;
  useEffect(() => {
    if (glide) return;
    // Replay turned driving off: stop the frame loop and show the latest positions.
    cancelAnimationFrame(driveRaf.current); driveRaf.current = 0;
    driveRef.current.clear(); lastDataAt.current = 0;
  }, [glide]);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      // Back in the tab: put everything at its latest place, then carry on from the next update.
      for (const s of driveRef.current.values()) s.shown = s.to;
      const m = map.current; if (m && glide && m.getSource("sc-vehicles")) paintVehicles(m, shownRef.current());
    };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); cancelAnimationFrame(driveRaf.current); driveRaf.current = 0; };
  }, [glide]);

  useEffect(() => {
    // isStyleLoaded() is false while tiles load, which used to drop updates; our sources existing is the real test.
    const m = map.current; if (!m || !m.getSource("sc-vehicles")) return;
    const g = toGeo(data);
    if (glide) retargetDrive(m, data); else paintVehicles(m, data);
    (m.getSource("sc-routes") as GeoJSONSource).setData(g.routes);
    (m.getSource("sc-corridors") as GeoJSONSource).setData(g.corridors);
    (m.getSource("sc-draft") as GeoJSONSource).setData(g.draft);
    (m.getSource("sc-points") as GeoJSONSource).setData(g.points);
    (m.getSource("sc-shapes") as GeoJSONSource).setData(g.shapes);
    (m.getSource("sc-lines") as GeoJSONSource).setData(g.lines);
    (m.getSource("sc-frsc") as GeoJSONSource | undefined)?.setData(g.frsc);
  }, [data]);

  useEffect(() => {
    const m = map.current; if (!m || !fitTo || fitTo.length === 0) return;
    // Only when the place is not already in view at a similar zoom (e.g. viewing Lagos, opening an Abia incident flies to Abia).
    focusOn(m, fitTo);
  }, [fitTo]);

  // Google is a separate, staff-only view. Its content is never mixed into the MapLibre map (Google terms).
  useEffect(() => {
    if (provider !== "google" || !config.googleKey || !gEl.current) return;
    type G = { maps: { Map: new (el: HTMLElement, o: object) => object; Marker: new (o: object) => object } };
    const w = window as unknown as { google?: G };
    const draw = () => {
      const gm = w.google!.maps; const c = map.current?.getCenter();
      const gmap = new gm.Map(gEl.current!, { center: { lat: c?.lat ?? 7.9, lng: c?.lng ?? 6.2 }, zoom: Math.round(map.current?.getZoom() ?? 6), mapTypeId: "hybrid", disableDefaultUI: false });
      for (const v of dataRef.current.vehicles ?? []) new gm.Marker({ map: gmap, position: { lat: v.lat, lng: v.lon }, title: v.label });
    };
    if (w.google?.maps) { draw(); return; }
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(config.googleKey)}&v=weekly`;
    s.async = true; s.onload = draw; s.onerror = () => { setNote("Google Maps failed to load."); setProvider("company"); };
    document.head.appendChild(s);
  }, [provider, config.googleKey]);

  return (
    <div className={`absolute inset-0 ${className}`}>
      <div ref={el} style={{ position: "absolute", inset: 0, visibility: provider === "google" ? "hidden" : "visible" }} />
      {provider !== "google" && <MapHoverCard tip={hoverTip} />}
      {provider === "google" && <div ref={gEl} style={{ position: "absolute", inset: 0 }} />}
      {showToggle && config.googleKey && (
        <div data-sc-avoid="provider" className="sc-glass absolute left-3 bottom-3 z-10 flex items-center gap-1 rounded-lg p-1 text-xs font-semibold text-snow shadow ring-1 ring-fg/10">
          <button onClick={() => setProvider((p) => (p === "google" ? "company" : p))} className={`rounded-md px-2 py-1 ${provider !== "google" ? "bg-fg/10" : ""}`} title="CisTech Map, OpenStreetMap data">
            {provider === "osm-public" ? "OSM (fallback)" : "CisTech Map"}
          </button>
          <button onClick={() => setProvider("google")} className={`rounded-md px-2 py-1 ${provider === "google" ? "bg-fg/10" : ""}`} title="Google satellite (staff)">Google</button>
        </div>
      )}
      {note && <div role="status" data-sc-avoid="note" style={{ top: noteTop }} className="absolute right-3 z-10 max-w-[min(420px,70%)] rounded-md bg-amber px-3 py-1 text-xs font-semibold text-abyss shadow">{note}</div>}
    </div>
  );
}
