"use client";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, GeoJSONSource, MapMouseEvent, MapLayerMouseEvent, ErrorEvent } from "maplibre-gl";
import type { MapClientConfig } from "@/lib/map/config";

export type LngLat = [number, number];
export type VehicleState = "ok" | "warn" | "alert" | "stale";
export interface MapVehicle { id: string; label: string; lon: number; lat: number; heading: number | null; state: VehicleState; tripId?: string }
export interface MapRoute { id: string; path: LngLat[]; highlight?: boolean }
export interface MapCorridor { id: string; name: string; severity: "low" | "medium" | "high"; polygon: LngLat[] }
export interface MapLine { id: string; path: LngLat[]; color: string; width?: number; dashed?: boolean; opacity?: number }
export interface MapData {
  vehicles?: MapVehicle[]; routes?: MapRoute[]; corridors?: MapCorridor[]; draft?: LngLat[];
  points?: { id: string; lon: number; lat: number; label: string; kind: "park" | "incident" | "me" | "landmark" | "replay" | "nearby" }[];
  /** Advisory shapes (GeoJSON with a `color` property on each feature). */
  shapes?: GeoJSON.FeatureCollection;
  /** Free lines, e.g. a replayed trail and its deviation segments. */
  lines?: MapLine[];
}

if (typeof window !== "undefined") maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const COLORS: Record<VehicleState, string> = { ok: "#1FA45B", warn: "#F2A93B", alert: "#E5484D", stale: "#6B7280" };
const SEV: Record<string, string> = { low: "#F2A93B", medium: "#F28C3B", high: "#E5484D" };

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
    vehicles: fc((d.vehicles ?? []).map((v) => ({ type: "Feature", id: undefined, geometry: { type: "Point", coordinates: [v.lon, v.lat] }, properties: { id: v.id, label: v.label, heading: v.heading ?? 0, icon: "chev-" + v.state, state: v.state, tripId: v.tripId ?? "" } }))),
    routes: fc((d.routes ?? []).map((r) => ({ type: "Feature", geometry: { type: "LineString", coordinates: r.path }, properties: { id: r.id, hl: r.highlight ? 1 : 0 } }))),
    corridors: fc((d.corridors ?? []).filter((c) => c.polygon.length >= 3).map((c) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...c.polygon, c.polygon[0]]] }, properties: { id: c.id, name: c.name, color: SEV[c.severity] } }))),
    draft: fc(d.draft && d.draft.length ? [
      { type: "Feature", geometry: { type: "LineString", coordinates: d.draft.length > 2 ? [...d.draft, d.draft[0]] : d.draft }, properties: {} },
      ...d.draft.map((p) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: p }, properties: {} })),
    ] : []),
    shapes: d.shapes ?? fc([]),
    lines: fc((d.lines ?? []).filter((l) => l.path.length >= 2).map((l) => ({ type: "Feature", geometry: { type: "LineString", coordinates: l.path }, properties: { id: l.id, color: l.color, width: l.width ?? 3, dashed: l.dashed ? 1 : 0, opacity: l.opacity ?? 0.95 } }))),
    points: fc((d.points ?? []).map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { id: p.id, label: p.label, kind: p.kind } }))),
  };
}

export default function MapView({
  config, data, variant = "dark", center = [6.2, 7.9], zoom = 5.6, onVehicleClick, onMapClick, fitTo, className = "", showToggle = true, onReady,
}: {
  /** Called after every style load (including the OSM fallback), so tools can (re)add their own layers. */
  onReady?: (m: MlMap) => void;
  config: MapClientConfig; data: MapData; variant?: "dark" | "light"; center?: LngLat; zoom?: number;
  onVehicleClick?: (id: string) => void; onMapClick?: (p: LngLat) => void; fitTo?: LngLat[] | null; className?: string; showToggle?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const gEl = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const dataRef = useRef(data); dataRef.current = data;
  const cbRef = useRef({ onVehicleClick, onMapClick, onReady }); cbRef.current = { onVehicleClick, onMapClick, onReady };
  const [provider, setProvider] = useState<"company" | "osm-public" | "google">("company");
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!el.current) return;
    let fellBack = false, styled = false; // styled: a style has loaded, so later tile errors are not a reason to switch maps
    const m = new maplibregl.Map({
      container: el.current, style: `${config.styleUrl}?variant=${variant}`, center, zoom, attributionControl: { compact: true },
      dragRotate: false, pitchWithRotate: false, maxBounds: [[-1, 1.5], [18, 16]],
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    const fallback = () => {
      if (fellBack) return; fellBack = true;
      setProvider("osm-public"); setNote("Company map unreachable. Showing public OpenStreetMap tiles.");
      m.setStyle(config.fallbackStyleUrl);
    };
    const timer = setTimeout(() => { if (!styled) fallback(); }, 9000);
    m.on("error", (e: ErrorEvent) => { const msg = String(e.error?.message ?? ""); if (!styled && /style|fetch|Failed/i.test(msg)) fallback(); });
    m.on("style.load", () => {
      styled = true; clearTimeout(timer);
      const hdr = (m.getStyle() as { metadata?: Record<string, string> }).metadata;
      if (hdr?.["sc:provider"] === "osm-public") { setProvider("osm-public"); setNote("Company map unreachable. Showing public OpenStreetMap tiles."); }
      for (const s of ["ok", "warn", "alert", "stale"] as VehicleState[]) if (!m.hasImage("chev-" + s)) m.addImage("chev-" + s, chevron(COLORS[s]), { pixelRatio: 2 });
      const g = toGeo(dataRef.current);
      const src = (id: string, d: GeoJSON.FeatureCollection) => m.addSource(id, { type: "geojson", data: d });
      src("sc-shapes", g.shapes); src("sc-lines", g.lines); src("sc-corridors", g.corridors); src("sc-routes", g.routes); src("sc-draft", g.draft); src("sc-points", g.points); src("sc-vehicles", g.vehicles);
      m.addLayer({ id: "sc-corridor-fill", type: "fill", source: "sc-corridors", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.14 } });
      m.addLayer({ id: "sc-corridor-line", type: "line", source: "sc-corridors", paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [3, 2] } });
      m.addLayer({ id: "sc-corridor-label", type: "symbol", source: "sc-corridors", layout: { "text-field": ["get", "name"], "text-size": 11, "text-font": ["Noto Sans Regular"], "symbol-placement": "point" }, paint: { "text-color": "#F2A93B", "text-halo-color": variant === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.5 } });
      m.addLayer({ id: "sc-shape-fill", type: "fill", source: "sc-shapes", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["coalesce", ["get", "color"], "#F59E3B"], "fill-opacity": 0.1 } });
      m.addLayer({ id: "sc-shape-line", type: "line", source: "sc-shapes", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["coalesce", ["get", "color"], "#F59E3B"], "line-width": ["case", ["==", ["geometry-type"], "LineString"], 4, 1] } });
      m.addLayer({ id: "sc-shape-pt", type: "circle", source: "sc-shapes", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": ["coalesce", ["get", "color"], "#F59E3B"], "circle-stroke-color": "#0B1426", "circle-stroke-width": 2 } });
      m.addLayer({ id: "sc-route-band", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1FA45B", "line-opacity": ["case", ["==", ["get", "hl"], 1], 0.28, 0.1], "line-width": ["interpolate", ["linear"], ["zoom"], 5, 6, 12, 22] } });
      m.addLayer({ id: "sc-route-line", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1FA45B", "line-opacity": ["case", ["==", ["get", "hl"], 1], 1, 0.45], "line-width": ["case", ["==", ["get", "hl"], 1], 3, 1.5] } });
      m.addLayer({ id: "sc-lines", type: "line", source: "sc-lines", filter: ["==", ["get", "dashed"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "opacity"] } });
      m.addLayer({ id: "sc-lines-dash", type: "line", source: "sc-lines", filter: ["==", ["get", "dashed"], 1], paint: { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "opacity"], "line-dasharray": [1.5, 1.5] } });
      m.addLayer({ id: "sc-draft-line", type: "line", source: "sc-draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#F2A93B", "line-width": 2 } });
      m.addLayer({ id: "sc-draft-pt", type: "circle", source: "sc-draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#F2A93B", "circle-stroke-color": "#0B1426", "circle-stroke-width": 2 } });
      m.addLayer({ id: "sc-points", type: "circle", source: "sc-points", paint: { "circle-radius": ["match", ["get", "kind"], "incident", 9, "replay", 7, "nearby", 7, "landmark", 5, 6], "circle-color": ["match", ["get", "kind"], "incident", "#E5484D", "me", "#3B82F6", "landmark", "#4EA8FF", "replay", "#F5B841", "nearby", "#FF9F43", "park", "#3DDC97", "#F4F6F8"], "circle-stroke-color": "#0B1426", "circle-stroke-width": 2, "circle-opacity": 0.95 } });
      m.addLayer({ id: "sc-point-labels", type: "symbol", source: "sc-points", filter: ["in", ["get", "kind"], ["literal", ["landmark", "park", "nearby"]]], minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, 1.2], "text-anchor": "top", "text-font": ["Noto Sans Regular"] }, paint: { "text-color": "#CFE3FF", "text-halo-color": "#0B1426", "text-halo-width": 1.4 } });
      m.addLayer({ id: "sc-vehicles", type: "symbol", source: "sc-vehicles", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "heading"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.8, 12, 1.2] } });
      m.addLayer({ id: "sc-vehicle-labels", type: "symbol", source: "sc-vehicles", minzoom: 7, layout: { "text-field": ["get", "label"], "text-size": 11, "text-offset": [0, 1.6], "text-font": ["Noto Sans Regular"] }, paint: { "text-color": variant === "dark" ? "#F4F6F8" : "#14213A", "text-halo-color": variant === "dark" ? "#0B1426" : "#fff", "text-halo-width": 1.5 } });
    });
    m.on("style.load", () => cbRef.current.onReady?.(m));
    m.on("click", "sc-vehicles", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id) cbRef.current.onVehicleClick?.(String(id)); });
    m.on("mouseenter", "sc-vehicles", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mouseleave", "sc-vehicles", () => { m.getCanvas().style.cursor = ""; });
    m.on("click", (e: MapMouseEvent) => cbRef.current.onMapClick?.([e.lngLat.lng, e.lngLat.lat]));
    return () => { clearTimeout(timer); m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.styleUrl, config.fallbackStyleUrl, variant]);

  useEffect(() => {
    // isStyleLoaded() is false while tiles load, which used to drop updates; our sources existing is the real test.
    const m = map.current; if (!m || !m.getSource("sc-vehicles")) return;
    const g = toGeo(data);
    (m.getSource("sc-vehicles") as GeoJSONSource).setData(g.vehicles);
    (m.getSource("sc-routes") as GeoJSONSource).setData(g.routes);
    (m.getSource("sc-corridors") as GeoJSONSource).setData(g.corridors);
    (m.getSource("sc-draft") as GeoJSONSource).setData(g.draft);
    (m.getSource("sc-points") as GeoJSONSource).setData(g.points);
    (m.getSource("sc-shapes") as GeoJSONSource).setData(g.shapes);
    (m.getSource("sc-lines") as GeoJSONSource).setData(g.lines);
  }, [data]);

  useEffect(() => {
    const m = map.current; if (!m || !fitTo || fitTo.length === 0) return;
    if (fitTo.length === 1) { m.easeTo({ center: fitTo[0], zoom: 11, duration: 600 }); return; }
    const b = new maplibregl.LngLatBounds(fitTo[0], fitTo[0]); fitTo.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: 60, duration: 600, maxZoom: 12 });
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

  const dark = variant === "dark";
  return (
    <div className={`absolute inset-0 ${className}`}>
      <div ref={el} style={{ position: "absolute", inset: 0, visibility: provider === "google" ? "hidden" : "visible" }} />
      {provider === "google" && <div ref={gEl} style={{ position: "absolute", inset: 0 }} />}
      {showToggle && (
        <div className={`absolute left-3 bottom-3 z-10 flex items-center gap-1 rounded-lg p-1 text-xs font-semibold shadow ${dark ? "bg-night/90 text-snow ring-1 ring-line" : "bg-white/95 text-ink ring-1 ring-black/10"}`}>
          <button onClick={() => setProvider((p) => (p === "google" ? "company" : p))} className={`rounded-md px-2 py-1 ${provider !== "google" ? "bg-safe text-white" : ""}`} title="Company map, OpenStreetMap data">
            {provider === "osm-public" ? "OSM (fallback)" : "Our map"}
          </button>
          {config.googleKey && (
            <button onClick={() => setProvider("google")} className={`rounded-md px-2 py-1 ${provider === "google" ? "bg-safe text-white" : ""}`} title="Google satellite and imagery for staff, used only where our map is limited">Google</button>
          )}
        </div>
      )}
      {note && <div className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-md bg-amber px-3 py-1 text-xs font-semibold text-night shadow">{note}</div>}
    </div>
  );
}
