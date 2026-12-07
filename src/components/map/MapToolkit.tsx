"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Map as MlMap, GeoJSONSource, MapMouseEvent, LngLatBoundsLike } from "maplibre-gl";
import { registerHoverSource, resolveToolkitFeature, TOOLKIT_HOVER_LAYERS } from "@/lib/map/hover";
import type { LngLat } from "@/lib/geo";
import { toolbarShift } from "@/lib/toolbarShift";
import { useMapStyle } from "@/lib/client/mapStyle";
import { themeFor } from "@/lib/theme";
import type { AreaInput } from "@/lib/area/geometry";
import type { AreaItem } from "@/lib/area/query";
import NearestPanel, { type NearFocus } from "./NearestPanel";
import AreaQueryPanel, { AreaQueryViewToggle, overlayCandidate, useAreaQueryView, type QueryCandidate } from "./AreaQueryPanel";
import { OVERLAY_LAYERS, overlayForLayer } from "@/lib/area/overlayShapes";
import { groupTools, TOOL_GROUPS, type ToolGroupId } from "@/lib/toolGroups";
import {
  addMeasurement, measureColors, measureFeatures, measurementLabel, parseMeasurements, removeMeasurement, MEASURE_LINE_DASH, MEASURE_LINE_WIDTH, type Measurement,
  PALETTE, commit, deleteVertex, describe, finishFreehand, fmtArea, fmtDist, fromGeoJSON, handlesFor, history, insertVertex, measureArea, measureLine,
  moveVertex, newId, perimeter, redo, toGeoJSON, undo, type History, type MarkerKind, type TFeature,
  circleRadius, circleRing,
} from "@/lib/mapTools";

/**
 * Drawing and measuring toolkit for any MapLibre map: polyline, polygon, freehand, text, fence/barricade markers, colours,
 * select + vertex edit + delete, undo/redo, distance/area measuring, GeoJSON import/export and "mark area" from a
 * state / LGA / town name. Everything runs in the browser on our own geometry code; no map vendor API is used.
 */
export type Tool = "select" | "line" | "circle" | "polygon" | "freehand" | "text" | "marker" | "measure" | "measure-area" | "query" | "nearest";
export interface ToolkitApi {
  features: TFeature[]; selected: TFeature | null;
  load: (fs: TFeature[]) => void; replace: (fs: TFeature[]) => void; add: (fs: TFeature[]) => void; clear: () => void; select: (id: string | null) => void;
  geojson: () => GeoJSON.FeatureCollection;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const TOOLS: { id: Tool; label: string; key: string; icon: ReactNode }[] = [
  { id: "select", label: "Select and edit", key: "V", icon: <path d="M5 3l14 8-6 2-3 6z" /> },
  { id: "line", label: "Line", key: "L", icon: <><path d="M4 18L10 8l5 6 5-9" /><circle cx="4" cy="18" r="1.6" /><circle cx="20" cy="5" r="1.6" /></> },
  { id: "circle", label: "Circle", key: "C", icon: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="1.3" /><path d="M12 12h8" strokeDasharray="2 1.5" /></> },
  { id: "polygon", label: "Polygon", key: "P", icon: <path d="M5 8l7-4 7 5-2 9H7z" /> },
  { id: "freehand", label: "Freehand", key: "F", icon: <path d="M3 17c3-6 5 2 8-3s4-8 6-5 1 6 4 5" /> },
  { id: "text", label: "Text label", key: "T", icon: <path d="M5 5h14M12 5v14" /> },
  { id: "marker", label: "Fence, barricade or pin", key: "M", icon: <><path d="M4 9h16M4 15h16" /><path d="M6 6v12M12 6v12M18 6v12" /></> },
  { id: "measure", label: "Measure distance", key: "D", icon: <><path d="M3 17L17 3l4 4L7 21z" /><path d="M7 13l2 2M10 10l2 2M13 7l2 2" /></> },
  { id: "measure-area", label: "Measure area", key: "A", icon: <><rect x="4" y="4" width="16" height="16" rx="1" strokeDasharray="3 2" /><path d="M9 12h6" /></> },
  { id: "query", label: "Query area", key: "Q", icon: <><path d="M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3" /><circle cx="11" cy="11" r="3.5" /><path d="M13.6 13.6L17 17" /></> },
  { id: "nearest", label: "Nearest landmark", key: "N", icon: <><circle cx="12" cy="12" r="2.2" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /><circle cx="12" cy="12" r="6.5" /></> },
];
/** Tools that need a signed-in staff account and our APIs (not used on the corridor editor). */
const SMART: Tool[] = ["query", "nearest"];
const HINT: Record<Tool, string> = {
  select: "Select a shape, drag its handles. Delete removes.",
  line: "Click points · Enter to finish · Esc cancels",
  circle: "Drag from the centre to the radius",
  polygon: "Click corners · Enter to close",
  freehand: "Hold and draw",
  text: "Type a label, then click the map",
  marker: "Pick a marker, then click the map",
  measure: "Click points · Double-click to finish",
  "measure-area": "Click corners · Double-click to finish",
  query: "",
  nearest: "",
};

/** Applies Day/Night colours to distance lines and labels. Area fills and strokes stay on the picker colour; only casing and label halo adapt for contrast. */
function paintMeasures(m: MlMap, theme: "dark" | "light") {
  const c = measureColors(theme);
  const set = (l: string, p: string, v: unknown) => { if (m.getLayer(l)) m.setPaintProperty(l, p as never, v as never); };
  const area = ["coalesce", ["get", "color"], PALETTE[0]];
  const byKind = (areaVal: unknown, lineVal: unknown) => ["case", ["==", ["get", "kind"], "area"], areaVal, lineVal];
  set("tk-measure-fill", "fill-color", area);
  set("tk-measure-casing", "line-color", ["coalesce", ["get", "casing"], c.halo]);
  set("tk-measure-line", "line-color", area);
  set("tk-measure-dist", "line-color", c.line);
  set("tk-measure-pt", "circle-color", byKind(area, c.point));
  set("tk-measure-pt", "circle-stroke-color", byKind(["coalesce", ["get", "casing"], c.pointStroke], c.pointStroke));
  set("tk-measure-label", "text-color", byKind(area, c.text));
  set("tk-measure-label", "text-halo-color", byKind(["coalesce", ["get", "halo"], c.halo], c.halo));
}

function markerIcon(kind: MarkerKind) {
  const s = 48, c = document.createElement("canvas"); c.width = c.height = s; const g = c.getContext("2d")!;
  if (kind === "pin") { g.fillStyle = "#fff"; g.beginPath(); g.arc(24, 24, 9, 0, Math.PI * 2); g.fill(); }
  else {
    const a = kind === "fence" ? "#F59E3B" : "#FF5A5F";
    g.fillStyle = "#0B1426"; g.fillRect(4, 14, 40, 20);
    for (let i = 0; i < 6; i++) { g.fillStyle = i % 2 ? "#ffffff" : a; g.beginPath(); g.moveTo(6 + i * 7, 32); g.lineTo(13 + i * 7, 16); g.lineTo(20 + i * 7, 16); g.lineTo(13 + i * 7, 32); g.closePath(); g.fill(); }
    g.strokeStyle = "#0B1426"; g.lineWidth = 2; g.strokeRect(5, 15, 38, 18);
    g.fillStyle = "#0B1426"; g.fillRect(9, 33, 3, 10); g.fillRect(36, 33, 3, 10);
  }
  return { width: s, height: s, data: new Uint8Array(g.getImageData(0, 0, s, s).data.buffer) };
}

export default function MapToolkit({ map, storageKey, tools, children, initialOpen = true, onChange, apiRef, top = 12, bottom = 12, smart = false, focus = null, onItem }: {
  apiRef?: { current: ToolkitApi | null };
  /** Space kept free under the toolbar (the live map's dock), in px. */
  bottom?: number;
  /** Adds Query area and Nearest landmark (staff maps only). */
  smart?: boolean;
  /** The map item the host has selected (e.g. a vehicle); Nearest landmark uses it. */
  focus?: NearFocus | null;
  /** Called when an item from Query area is shown on the map; return true when the host handled it (e.g. selected the vehicle). */
  onItem?: (it: AreaItem | null) => boolean | void;
  /** Distance of the toolbar from the top of the map, in px (the live map leaves room for its top bar). */
  top?: number;
  map: MlMap | null; storageKey?: string; tools?: Tool[]; initialOpen?: boolean;
  /** Extra panel content with access to the drawing (e.g. "Save as advisory"). */
  children?: (api: ToolkitApi) => ReactNode;
  onChange?: (fs: TFeature[]) => void;
}) {
  const [h, setH] = useState<History>(() => history());
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState<string>(PALETTE[0]);
  const [marker, setMarker] = useState<MarkerKind>("fence");
  const [label, setLabel] = useState("Roadblock");
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LngLat[]>([]);
  const barRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** Pixels the toolbar (and its panel) move right so they start where the widgets end; 0 returns them to the page edge. */
  const [shift, setShift] = useState(0);
  const [hover, setHover] = useState<LngLat | null>(null);
  const [measure, setMeasure] = useState<{ kind: "line" | "area"; pts: LngLat[]; done: boolean } | null>(null);
  /** Finished measurements stay on the map (several at once), each removable. */
  const [measures, setMeasures] = useState<Measurement[]>([]);
  const [selMeasure, setSelMeasure] = useState<string | null>(null);
  const [mapStyle] = useMapStyle();
  const theme = themeFor(mapStyle);
  const [point, setPoint] = useState<NearFocus | null>(null);
  const [queryId, setQueryId] = useState<string | null>(null);
  const [overlayCand, setOverlayCand] = useState<QueryCandidate | null>(null);
  const queryView = useAreaQueryView();
  const [bufferM, setBufferM] = useState(1000);
  const [queryAfterDraw, setQueryAfterDraw] = useState(false);
  const [availH, setAvailH] = useState(10_000);
  const [flyout, setFlyout] = useState<ToolGroupId | null>(null);
  const [lastInGroup, setLastInGroup] = useState<Partial<Record<ToolGroupId, Tool>>>({});
  const [open, setOpen] = useState(initialOpen);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState(""); const [hits, setHits] = useState<{ id: string; label: string }[]>([]); const [townKm, setTownKm] = useState(5);
  const [zones, setZones] = useState<{ id: string; name: string; state: string | null }[] | null>(null);
  const loadZones = () => { if (!zones) { setZones([]); fetch("/api/areas?level=senatorial").then((r) => r.json()).then((j) => setZones(j.results ?? [])).catch(() => setZones(null)); } };
  const fileRef = useRef<HTMLInputElement>(null);

  const S = useRef({ h, tool, color, marker, label, selId, draft, measure, measures, queryAfterDraw, theme, selMeasure }); S.current = { h, tool, color, marker, label, selId, draft, measure, measures, queryAfterDraw, theme, selMeasure };
  const features = h.present;
  const selected = features.find((f) => f.id === selId) ?? null;
  const set = useCallback((next: TFeature[]) => setH((x) => commit(x, next)), []);

  // Persist the drawing locally so a reload does not lose work.
  useEffect(() => {
    if (!storageKey) return;
    try { const raw = localStorage.getItem(storageKey); if (raw) setH(history(JSON.parse(raw))); } catch { /* ignore */ }
  }, [storageKey]);
  useEffect(() => { if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(features)); } catch { /* full */ } onChange?.(features); }, [features, storageKey, onChange]);
  useEffect(() => {
    if (!storageKey) return;
    try { setMeasures(parseMeasurements(JSON.parse(localStorage.getItem(`${storageKey}-measures`) ?? "[]"))); } catch { /* ignore */ }
    try { setLastInGroup(JSON.parse(localStorage.getItem("sc-tk-groups") ?? "{}")); } catch { /* ignore */ }
  }, [storageKey]);
  useEffect(() => { if (storageKey) try { localStorage.setItem(`${storageKey}-measures`, JSON.stringify(measures)); } catch { /* full */ } }, [measures, storageKey]);
  /** Ends the measurement being drawn: kept on the map when it has enough points. */
  const finishMeasure = useCallback(() => {
    const me = S.current.measure; if (!me) return;
    if (!me.done) { const m: Measurement = { id: newId(), kind: me.kind, pts: me.pts, ...(me.kind === "area" ? { color: S.current.color } : {}) }; setMeasures((l) => addMeasurement(l, m)); setSelMeasure(m.id); }
    setMeasure(null);
  }, []);

  // ---- map layers -------------------------------------------------------------------------
  const ensure = useCallback((m: MlMap) => {
    if (!m.getStyle()) return;
    for (const k of ["pin", "fence", "barricade"] as MarkerKind[]) if (!m.hasImage("tk-" + k)) m.addImage("tk-" + k, markerIcon(k), { pixelRatio: 2 });
    for (const id of ["tk-features", "tk-draft", "tk-handles", "tk-measure"]) if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: EMPTY });
    const L = (o: Parameters<MlMap["addLayer"]>[0]) => { if (!m.getLayer(o.id)) m.addLayer(o); };
    const geo = (t: string) => ["==", ["geometry-type"], t] as ["==", ["geometry-type"], string];
    L({ id: "tk-fill", type: "fill", source: "tk-features", filter: geo("Polygon"), paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["==", ["get", "sel"], 1], 0.18, 0.1] } });
    L({ id: "tk-line", type: "line", source: "tk-features", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["geometry-type"], "Polygon"], ["case", ["==", ["get", "sel"], 1], 1.5, 1], ["case", ["==", ["get", "sel"], 1], 2, 1.6]] } });
    L({ id: "tk-pin", type: "circle", source: "tk-features", filter: ["all", geo("Point"), ["==", ["get", "tool"], "marker"], ["==", ["get", "marker"], "pin"]], paint: { "circle-radius": ["case", ["==", ["get", "sel"], 1], 9, 7], "circle-color": ["get", "color"], "circle-stroke-color": "#0B1426", "circle-stroke-width": 2 } });
    L({ id: "tk-marker", type: "symbol", source: "tk-features", filter: ["all", geo("Point"), ["==", ["get", "tool"], "marker"], ["!=", ["get", "marker"], "pin"]], layout: { "icon-image": ["concat", "tk-", ["get", "marker"]], "icon-allow-overlap": true, "icon-size": ["case", ["==", ["get", "sel"], 1], 1.25, 1], "text-field": ["coalesce", ["get", "text"], ""], "text-size": 11, "text-offset": [0, 1.6], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": "#fff", "text-halo-color": "#0B1426", "text-halo-width": 1.4 } });
    L({ id: "tk-text", type: "symbol", source: "tk-features", filter: ["all", geo("Point"), ["==", ["get", "tool"], "text"]], layout: { "text-field": ["get", "text"], "text-size": ["case", ["==", ["get", "sel"], 1], 16, 14], "text-font": ["Noto Sans Regular"], "text-allow-overlap": true }, paint: { "text-color": ["get", "color"], "text-halo-color": "#0B1426", "text-halo-width": 2 } });
    L({ id: "tk-draft-line", type: "line", source: "tk-draft", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [2, 1.5] } });
    L({ id: "tk-draft-pt", type: "circle", source: "tk-draft", filter: geo("Point"), paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2, 14, 3], "circle-color": "#fff", "circle-stroke-color": ["get", "color"], "circle-stroke-width": 1 } });
    // Measurements: area outlines keep a contrasting casing and the picker colour. Distance is a thin dashed stroke (a wider invisible line underneath keeps it easy to click).
    L({ id: "tk-measure-fill", type: "fill", source: "tk-measure", filter: geo("Polygon"), paint: { "fill-opacity": ["case", ["==", ["get", "sel"], 1], 0.16, 0.09] } });
    L({ id: "tk-measure-casing", type: "line", source: "tk-measure", filter: ["==", ["get", "kind"], "area"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-width": ["case", ["==", ["get", "sel"], 1], 7, 5.5], "line-opacity": 0.9 } });
    L({ id: "tk-measure-line", type: "line", source: "tk-measure", filter: ["==", ["get", "kind"], "area"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-width": ["case", ["==", ["get", "sel"], 1], 3.2, 2.4] } });
    L({ id: "tk-measure-dist-hit", type: "line", source: "tk-measure", filter: ["all", ["==", ["get", "kind"], "line"], ["!=", ["geometry-type"], "Point"]], layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": "#000000", "line-width": 12, "line-opacity": 0 } });
    L({ id: "tk-measure-dist", type: "line", source: "tk-measure", filter: ["all", ["==", ["get", "kind"], "line"], ["!=", ["geometry-type"], "Point"]], layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-width": MEASURE_LINE_WIDTH, "line-dasharray": [...MEASURE_LINE_DASH] } });
    L({ id: "tk-measure-pt", type: "circle", source: "tk-measure", filter: ["all", geo("Point"), ["!", ["has", "label"]]], paint: { "circle-radius": ["case", ["==", ["get", "kind"], "line"], 2.6, 3.8], "circle-stroke-width": 1.5 } });
    L({ id: "tk-measure-label", type: "symbol", source: "tk-measure", filter: ["has", "label"], layout: { "text-field": ["get", "label"], "text-size": 12.5, "text-offset": [0, -1.35], "text-font": ["Noto Sans Regular"], "text-allow-overlap": true }, paint: { "text-halo-width": 2.2 } });
    paintMeasures(m, S.current.theme);
    L({ id: "tk-handle-mid", type: "circle", source: "tk-handles", minzoom: 10, filter: ["==", ["get", "mid"], 1], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1.25, 13, 2, 16, 2.25], "circle-color": "#0B1426", "circle-stroke-color": "#fff", "circle-stroke-width": 1, "circle-opacity": 0.9 } });
    L({ id: "tk-handle", type: "circle", source: "tk-handles", minzoom: 9, filter: ["==", ["get", "mid"], 0], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2, 12, 3, 16, 3.5], "circle-color": "#fff", "circle-stroke-color": "#0B1426", "circle-stroke-width": 1 } });
    registerHoverSource(m, "toolkit", TOOLKIT_HOVER_LAYERS, resolveToolkitFeature);
  }, []);

  const render = useCallback(() => {
    // (measurements are drawn from measureFeatures below)
    const m = map; if (!m || !m.getSource("tk-features")) return;
    const { h: hh, selId: sel, draft: d, tool: t, color: c, measure: me } = S.current;
    const g = toGeoJSON(hh.present); g.features.forEach((f) => { (f.properties as Record<string, unknown>).sel = f.properties?.id === sel ? 1 : 0; });
    (m.getSource("tk-features") as GeoJSONSource).setData(g);
    const live = hover && d.length && (t === "line" || t === "polygon") ? [...d, hover] : d;
    const df: GeoJSON.Feature[] = live.slice(0, t === "circle" ? 1 : undefined).map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: { color: c } }));
    if (t === "circle" && d.length === 2) { const r = circleRadius({ coords: d }); if (r > 0) { const ring = circleRing(d[0]!, r); df.push({ type: "Feature", geometry: { type: "LineString", coordinates: [...ring, ring[0]!] }, properties: { color: c } }, { type: "Feature", geometry: { type: "LineString", coordinates: d }, properties: { color: c } }); } }
    else if (live.length >= 2) df.push({ type: "Feature", geometry: { type: "LineString", coordinates: t === "polygon" && live.length >= 3 ? [...live, live[0]] : live }, properties: { color: c } });
    (m.getSource("tk-draft") as GeoJSONSource).setData({ type: "FeatureCollection", features: df });
    const selFeat = hh.present.find((f) => f.id === sel);
    (m.getSource("tk-handles") as GeoJSONSource).setData(t === "select" ? handlesFor(selFeat, { zoom: m.getZoom(), project: (p) => m.project(p) }) : EMPTY);
    (m.getSource("tk-measure") as GeoJSONSource).setData(measureFeatures(S.current.measures, me ? { ...me, color: S.current.color } : null, hover, S.current.selMeasure));
  }, [map, hover]);
  useEffect(() => { render(); }, [render, h, selId, draft, tool, color, measure, measures, selMeasure]);
  // Day ↔ Night: recolour distance lines and labels; area measurements keep their picker colour.
  useEffect(() => { if (map?.getLayer("tk-measure-dist") || map?.getLayer("tk-measure-line")) paintMeasures(map, theme); }, [map, theme]);
  // Handles are thinned by screen size, so they must be rebuilt as the user zooms.
  useEffect(() => {
    if (!map) return;
    const onZoom = () => render();
    map.on("zoom", onZoom);
    return () => { map.off("zoom", onZoom); };
  }, [map, render]);

  useEffect(() => {
    if (!map) return;
    const onLoad = () => { try { ensure(map); render(); } catch { /* style not ready yet; style.load will call again */ } };
    onLoad();
    map.on("style.load", onLoad);
    return () => { map.off("style.load", onLoad); };
  }, [map, ensure, render]);

  // ---- interaction ------------------------------------------------------------------------
  const finishDraft = useCallback(() => {
    const { tool: t, draft: d, color: c, h: hh } = S.current;
    if ((t === "line" && d.length >= 2) || (t === "polygon" && d.length >= 3)) { const f: TFeature = { id: newId(), kind: t, coords: d, color: c }; set([...hh.present, f]); setSelId(f.id); }
    setDraft([]);
  }, [set]);

  useEffect(() => {
    const m = map; if (!m) return;
    const drawing = () => ["line", "circle", "polygon", "freehand", "measure", "measure-area"].includes(S.current.tool);
    const pt = (e: MapMouseEvent): LngLat => [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
    const hitLayers = () => ["tk-fill", "tk-line", "tk-pin", "tk-marker", "tk-text"].filter((l) => m.getLayer(l));
    let drag: { id: string; index: number } | null = null;
    let free: LngLat[] | null = null;
    let circ: LngLat | null = null;
    let lastClick = 0;
    let justDragged = false;

    const click = (e: MapMouseEvent) => {
      const s = S.current; const p = pt(e);
      if (Date.now() - lastClick < 280 && (s.tool === "line" || s.tool === "polygon" || s.tool.startsWith("measure"))) return; // part of a double-click
      lastClick = Date.now();
      if (s.tool === "line" || s.tool === "polygon") setDraft((d) => [...d, p]);
      else if (s.tool === "text") { const f: TFeature = { id: newId(), kind: "text", coords: [p], color: s.color, text: s.label.trim() || "Note" }; set([...s.h.present, f]); setSelId(f.id); }
      else if (s.tool === "marker") { const f: TFeature = { id: newId(), kind: "marker", coords: [p], color: s.color, marker: s.marker }; set([...s.h.present, f]); setSelId(f.id); }
      else if (s.tool === "measure" || s.tool === "measure-area") {
        const kind = s.tool === "measure" ? "line" : "area";
        setMeasure((me) => (!me || me.done || me.kind !== kind ? { kind, pts: [p], done: false } : { ...me, pts: [...me.pts, p] }));
      } else if (s.tool === "nearest") {
        // A map item under the pointer (vehicle, park, incident…) or else the clicked point.
        const hit = m.queryRenderedFeatures(e.point).find((f) => !f.layer.id.startsWith("tk-") && m.getSource(f.source)?.type === "geojson" && (f.properties?.label || f.properties?.name || f.properties?.title));
        const at: LngLat = hit && hit.geometry.type === "Point" ? (hit.geometry.coordinates as LngLat) : p;
        setPoint({ label: hit ? String(hit.properties?.label || hit.properties?.name || hit.properties?.title) : `Point ${p[1].toFixed(4)}, ${p[0].toFixed(4)}`, at });
      } else if (s.tool === "query") {
        const layers = ["tk-fill", "tk-line", "tk-measure-fill", "tk-measure-line", "tk-measure-dist-hit"].filter((l) => m.getLayer(l));
        const hit = m.queryRenderedFeatures(e.point, { layers })[0];
        const id = hit?.properties?.id ? String(hit.properties.id) : null;
        if (id && id !== "__current") setQueryId(id);
        else if (!id) {
          // A map overlay under the pointer (geofence, advisory, risk zone, park, route corridor): query its real shape.
          const ovLayers = OVERLAY_LAYERS.filter((l) => m.getLayer(l));
          for (const f of ovLayers.length ? m.queryRenderedFeatures(e.point, { layers: ovLayers }) : []) {
            const ref = overlayForLayer(f.layer.id, f.properties);
            if (!ref) continue;
            const c = overlayCandidate({ ...ref, label: f.properties?.name ? String(f.properties.name) : undefined });
            setOverlayCand(c); setQueryId(c.id);
            break;
          }
        }
      } else if (s.tool === "select") {
        if (justDragged) { justDragged = false; return; }
        const hit = m.queryRenderedFeatures(e.point, { layers: hitLayers() })[0];
        setSelId(hit ? String(hit.properties?.id) : null);
      }
    };
    const dbl = (e: MapMouseEvent) => {
      const s = S.current;
      // The first click of the double-click already added this point.
      if (s.tool === "line" || s.tool === "polygon") { e.preventDefault(); finishDraft(); }
      if (s.tool.startsWith("measure")) { e.preventDefault(); finishMeasure(); }
    };
    const move = (e: MapMouseEvent) => {
      const s = S.current;
      if (drag) { setH((x) => ({ ...x, present: moveVertex(x.present, drag!.id, drag!.index, pt(e)) })); return; }
      if (circ) { setDraft([circ, pt(e)]); return; }
      if (free) { const p = pt(e); const last = free[free.length - 1]; const a = m.project(last), b = m.project(p); if (Math.hypot(a.x - b.x, a.y - b.y) > 4) { free.push(p); setDraft([...free]); } return; }
      if (drawing()) setHover(pt(e)); else setHover((x) => (x ? null : x));
      if (s.tool === "select") {
        const hl = ["tk-handle", "tk-handle-mid"].filter((l) => m.getLayer(l));
        const over = m.queryRenderedFeatures(e.point, { layers: [...hl, ...hitLayers()] }).length > 0;
        m.getCanvas().style.cursor = over ? "pointer" : "";
      } else m.getCanvas().style.cursor = s.tool === "freehand" ? "crosshair" : drawing() || s.tool === "text" || s.tool === "marker" ? "crosshair" : "";
    };
    const down = (e: MapMouseEvent) => {
      const s = S.current;
      const oe = e.originalEvent as MouseEvent | undefined;
      if (oe && (oe.button !== 0 || oe.ctrlKey || oe.metaKey)) return; // right-drag / Ctrl+drag rotates the map
      if (s.tool === "freehand") { e.preventDefault(); m.dragPan.disable(); free = [pt(e)]; setDraft([...free]); return; }
      if (s.tool === "circle") { e.preventDefault(); m.dragPan.disable(); circ = pt(e); setDraft([circ]); return; }
      if (s.tool !== "select" || !s.selId) return;
      const hit = m.queryRenderedFeatures(e.point, { layers: ["tk-handle", "tk-handle-mid"].filter((l) => m.getLayer(l)) })[0];
      if (!hit) return;
      e.preventDefault(); m.dragPan.disable();
      const i = Number(hit.properties?.i);
      // Snapshot once before the drag so a single undo restores the shape.
      if (hit.properties?.mid === 1) { setH((x) => commit(x, insertVertex(x.present, s.selId!, i, pt(e)))); drag = { id: s.selId, index: i + 1 }; }
      else { setH((x) => commit(x, x.present)); drag = { id: s.selId, index: i }; }
      // Points (text, marker) have a single handle: moving it moves the shape.
    };
    const up = (e: MapMouseEvent) => {
      if (drag) { drag = null; justDragged = true; m.dragPan.enable(); }
      if (circ) {
        const c0 = circ; circ = null; m.dragPan.enable(); setDraft([]);
        const edge = pt(e); const a = m.project(c0), b = m.project(edge);
        if (Math.hypot(a.x - b.x, a.y - b.y) >= 6) { const f: TFeature = { id: newId(), kind: "circle", coords: [c0, edge], color: S.current.color }; set([...S.current.h.present, f]); setSelId(f.id); }
      }
      if (free) {
        const pts = finishFreehand(free); free = null; m.dragPan.enable(); setDraft([]);
        if (pts.length >= 2) { const f: TFeature = { id: newId(), kind: "freehand", coords: pts, color: S.current.color }; set([...S.current.h.present, f]); setSelId(f.id); }
      }
    };
    m.on("click", click); m.on("dblclick", dbl); m.on("mousemove", move); m.on("mousedown", down); m.on("mouseup", up);
    return () => { m.off("click", click); m.off("dblclick", dbl); m.off("mousemove", move); m.off("mousedown", down); m.off("mouseup", up); m.getCanvas().style.cursor = ""; m.dragPan.enable(); };
  }, [map, set, finishDraft, finishMeasure]);

  // Double-click zoom fights with "double-click to finish".
  useEffect(() => {
    if (!map) return;
    if (["line", "polygon", "measure", "measure-area"].includes(tool)) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
  }, [map, tool]);

  const del = useCallback(() => { const s = S.current; if (s.selId) { set(s.h.present.filter((f) => f.id !== s.selId)); setSelId(null); } }, [set]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const s = S.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); setH((x) => (e.shiftKey ? redo(x) : undo(x))); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); setH(redo); return; }
      if (e.key === "Escape") { setDraft([]); setMeasure(null); setSelId(null); setFlyout(null); return; }
      if (e.key === "Enter") { finishDraft(); finishMeasure(); return; }
      if (e.key === "Backspace" && s.draft.length) { e.preventDefault(); setDraft((d) => d.slice(0, -1)); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && s.selId) { e.preventDefault(); del(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tl = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (tl && (!tools || tools.includes(tl.id)) && (smart || !SMART.includes(tl.id))) { pick(tl.id); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [finishDraft, finishMeasure, del, tools, smart]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- mark area, import, export ---------------------------------------------------------------
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) loadZones(); }, [open]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => fetch(`/api/areas?q=${encodeURIComponent(q)}`, { signal: ctl.signal }).then((r) => r.json()).then((j) => setHits(j.results ?? [])).catch(() => {}), 200);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);
  const fit = useCallback((pts: LngLat[]) => {
    if (!map || !pts.length) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] as LngLatBoundsLike, { padding: 60, maxZoom: 13, duration: 600, bearing: map.getBearing(), pitch: map.getPitch() });
  }, [map]);

  useEffect(() => {
    if (!map) return;
    return () => { registerHoverSource(map, "toolkit", [], () => null)(); };
  }, [map]);

  const markArea = async (id: string) => {
    const r = await fetch(`/api/areas/${encodeURIComponent(id)}?km=${townKm}`); if (!r.ok) { setMsg("Could not load that area."); return; }
    const a = await r.json() as { name: string; level: string; ring: LngLat[]; note: string | null };
    const f: TFeature = { id: newId(), kind: "polygon", coords: a.ring, color: S.current.color, text: a.name };
    set([...S.current.h.present, f]); setSelId(f.id); setTool("select"); setHits([]); setQ(""); fit(a.ring);
    setMsg(`Marked ${a.name} (${a.level === "lga" ? "LGA" : a.level === "senatorial" ? "senatorial district" : a.level}). ${a.note ?? "OCHA COD-AB, CC BY-IGO"}`);
  };
  const importFile = async (file: File) => {
    try {
      if (file.size > 5_000_000) { setMsg("File is larger than 5 MB."); return; }
      const { features: fs, skipped } = fromGeoJSON(JSON.parse(await file.text()), S.current.color);
      if (!fs.length) { setMsg("Nothing found in that file."); return; }
      set([...S.current.h.present, ...fs]); fit(fs.flatMap((f) => f.coords));
      setMsg(`Imported ${fs.length} item${fs.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped}` : ""}.`);
    } catch { setMsg("That file is not valid GeoJSON."); }
  };
  const exportFile = () => {
    const blob = new Blob([JSON.stringify(toGeoJSON(S.current.h.present), null, 1)], { type: "application/geo+json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `safe-corridor-drawing-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "")}.geojson`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const api: ToolkitApi = useMemo(() => ({
    features, selected,
    load: (fs) => { setH(history(fs)); setSelId(null); fit(fs.flatMap((f) => f.coords)); },
    replace: (fs) => set(fs), add: (fs) => set([...S.current.h.present, ...fs]),
    clear: () => { set([]); setSelId(null); setMeasure(null); setDraft([]); }, select: setSelId, geojson: () => toGeoJSON(S.current.h.present),
  }), [features, selected, set, fit]);

  useEffect(() => { if (apiRef) apiRef.current = api; }, [api, apiRef]);

  /* Follow the widget panels: measure them (and the toolbar) with ResizeObserver so the shift tracks their real width. */
  useEffect(() => {
    const bar = barRef.current, box = bar?.offsetParent as HTMLElement | null;
    if (!bar || !box) return;
    const watched = new Set<Element>();
    let raf = 0;
    const measure = () => {
      raf = 0;
      const c = box.getBoundingClientRect();
      const rel = (r: DOMRect) => ({ left: r.left - c.left, right: r.right - c.left, top: r.top - c.top, bottom: r.bottom - c.top });
      const widgets = [...box.querySelectorAll("[data-sc-widget]")].map((el) => rel(el.getBoundingClientRect()));
      const b = rel(bar.getBoundingClientRect()), p = panelRef.current ? rel(panelRef.current.getBoundingClientRect()) : null;
      const legend = box.querySelector<HTMLElement>("[data-sc-avoid=legend]");
      const g = legend && legend.offsetParent && getComputedStyle(legend).display !== "none" && getComputedStyle(legend).visibility !== "hidden"
        ? rel(legend.getBoundingClientRect()) : null;
      setShift(toolbarShift({ widgets, bar: { top: b.top, bottom: Math.max(b.bottom, p?.bottom ?? 0) }, containerWidth: c.width, barWidth: panelRef.current ? 340 : 44 }));
      const floor = g ? Math.max(bottom, c.height - g.top + 8) : bottom;
      setAvailH(Math.max(120, c.height - top - floor));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(queue);
    const attach = () => { for (const el of box.querySelectorAll("[data-sc-widget], [data-sc-avoid=legend]")) if (!watched.has(el)) { watched.add(el); ro.observe(el); } for (const el of [...watched]) if (!box.contains(el)) { ro.unobserve(el); watched.delete(el); } queue(); };
    ro.observe(box); ro.observe(bar);
    const mo = new MutationObserver(attach);
    mo.observe(box, { childList: true, subtree: true });
    attach();
    return () => { ro.disconnect(); mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [open, top, bottom]);

  const pick = (t: Tool) => {
    setTool(t); setDraft([]); setOpen(true); setFlyout(null); setQueryAfterDraw(false);
    const g = TOOL_GROUPS.find((x) => x.tools.includes(t));
    if (g) setLastInGroup((l) => { const n = { ...l, [g.id]: t }; try { localStorage.setItem("sc-tk-groups", JSON.stringify(n)); } catch { /* ignore */ } return n; });
  };
  // Query area: candidates are every drawn shape and kept measurement; lines get a buffer.
  const candidates: QueryCandidate[] = useMemo(() => {
    const out: QueryCandidate[] = [];
    for (const f of features) {
      const name = f.text?.trim() || null;
      if (f.kind === "polygon" && f.coords.length >= 3) out.push({ id: f.id, label: name ?? describe(f), input: { kind: "polygon", ring: f.coords, name } });
      else if (f.kind === "circle" && f.coords.length >= 2) out.push({ id: f.id, label: name ?? describe(f), input: { kind: "circle", center: f.coords[0]!, radiusM: circleRadius(f), name } });
      else if ((f.kind === "line" || f.kind === "freehand") && f.coords.length >= 2) out.push({ id: f.id, label: name ?? `${describe(f)} (line)`, input: { kind: "line", path: f.coords, bufferM, name } });
    }
    for (const m of measures) out.push({ id: m.id, label: `Measured ${m.kind === "line" ? "line" : "area"} · ${measurementLabel(m)}`, input: m.kind === "area" ? { kind: "polygon", ring: m.pts } : { kind: "line", path: m.pts, bufferM } as AreaInput });
    return out;
  }, [features, measures, bufferM]);
  const queryTarget = candidates.find((c) => c.id === queryId) ?? (overlayCand && overlayCand.id === queryId ? overlayCand : null);
  // "Draw one" from the query panel: the next finished shape or measurement becomes the area.
  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = new Set(candidates.map((c) => c.id));
    if (queryAfterDraw) { const fresh = candidates.find((c) => !seen.current.has(c.id)); if (fresh) { setQueryId(fresh.id); setTool("query"); setQueryAfterDraw(false); } }
    seen.current = ids;
  }, [candidates, queryAfterDraw]);
  useEffect(() => { if (tool === "nearest" && focus) setPoint(focus); }, [tool, focus]);

  const shown = TOOLS.filter((t) => (!tools || tools.includes(t.id)) && (smart || !SMART.includes(t.id)));
  // Short screens: related tools collapse into groups with a fly-out (the group shows its last-used tool).
  const BTN = 38, FULL = (shown.length + 3) * BTN + 18;
  const grouped = availH < FULL;
  const items = groupTools(shown.map((t) => t.id), grouped);
  // Even grouped, never exceed the space: scroll as a last resort (fly-outs would clip, so only then).
  const tight = availH < (items.length + 3) * BTN + 18;
  const meas = measure && (measure.kind === "line" ? `${fmtDist(measureLine(measure.pts))}${measure.done ? "" : " so far"}` : measure.pts.length >= 3 ? `${fmtArea(measureArea(measure.pts))} · perimeter ${fmtDist(perimeter(measure.pts))}` : "Add at least 3 corners");
  const btn = "grid h-9 w-9 place-items-center rounded-lg transition hover:bg-fg/10";
  return (
    <>
      <div ref={barRef} data-sc-avoid="map-tools" data-shift={shift} data-grouped={grouped || undefined} style={{ top, left: 12 + shift, maxHeight: availH < 10_000 ? availH : undefined, overflowY: tight ? "auto" : undefined }} className="sc-tk-slide absolute z-[36] flex flex-col gap-1 rounded-xl bg-night/90 p-1 text-snow shadow-xl ring-1 ring-line backdrop-blur" role="toolbar" aria-label="Map tools">
        {items.map((it) => {
          if (it.type === "tool") { const t = TOOLS.find((x) => x.id === it.tool)!; return (
            <button key={t.id} title={`${t.label} (${t.key})`} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => pick(t.id)} data-tool={t.id}
              className={`${btn} ${tool === t.id ? "bg-mint/20 text-mint ring-1 ring-mint/40" : "text-snow/80"}`}>
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
            </button>
          ); }
          const g = TOOL_GROUPS.find((x) => x.id === it.group)!;
          const members = it.tools.map((id) => TOOLS.find((x) => x.id === id)!);
          const face = members.find((x) => x.id === tool) ?? members.find((x) => x.id === lastInGroup[g.id]) ?? members[0]!;
          const on = members.some((x) => x.id === tool);
          return (
            <div key={g.id} className="relative" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setFlyout(null); } }}>
              <button title={`${g.label}: ${face.label}`} aria-label={`${g.label} tools`} aria-haspopup="true" aria-expanded={flyout === g.id} onClick={() => setFlyout((f) => (f === g.id ? null : g.id))} data-group={g.id}
                className={`${btn} relative ${on ? "bg-mint/20 text-mint ring-1 ring-mint/40" : "text-snow/80"}`}>
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{face.icon}</svg>
                <svg viewBox="0 0 6 6" className="absolute bottom-1 right-1 h-1.5 w-1.5" aria-hidden><path d="M6 0v6H0z" fill="currentColor" opacity=".6" /></svg>
              </button>
              {flyout === g.id && (
                <div role="menu" aria-label={g.label} className="sc-pop absolute left-full top-0 z-10 ml-2 flex items-center gap-1 rounded-xl bg-night/95 p-1 shadow-xl ring-1 ring-line backdrop-blur" data-testid="tool-flyout">
                  <span className="px-1.5 text-[11px] font-medium text-snow/50">{g.label}</span>
                  {members.map((t) => (
                    <button key={t.id} role="menuitem" autoFocus={t.id === face.id} title={`${t.label} (${t.key})`} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => pick(t.id)} data-tool={t.id}
                      className={`${btn} ${tool === t.id ? "bg-mint/20 text-mint ring-1 ring-mint/40" : "text-snow/80"}`}>
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <span className="mx-1 my-0.5 h-px bg-line" />
        <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!h.past.length} onClick={() => setH(undo)} className={`${btn} disabled:opacity-30`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></svg></button>
        <button title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!h.future.length} onClick={() => setH(redo)} className={`${btn} disabled:opacity-30`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></svg></button>
        <button title={open ? "Hide panel" : "Show panel"} aria-label="Toggle tool panel" onClick={() => setOpen((o) => !o)} className={`${btn} text-snow/60`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8}><path d={open ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg></button>
      </div>
      {open && (
        <div ref={panelRef} data-sc-avoid="map-tools-panel" style={{ top, left: 60 + shift, maxHeight: `calc(100% - ${top + bottom}px)` }} className={`sc-tk-slide absolute z-[35] ${tool === "query" || tool === "nearest" ? "w-[340px]" : "w-[290px]"} overflow-y-auto rounded-xl bg-night/92 p-3 text-[13px] text-snow shadow-xl ring-1 ring-line backdrop-blur`}>
          <div className="flex items-center gap-2">
            <b className="min-w-0 flex-1 truncate font-semibold">{TOOLS.find((t) => t.id === tool)?.label}</b>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="text-[11px] tabular text-snow/40">{features.length} item{features.length === 1 ? "" : "s"}</span>
              {tool === "query" && <AreaQueryViewToggle layout={queryView.layout} onChange={queryView.chooseLayout} />}
            </span>
          </div>
          {HINT[tool] && <p className="mt-1 text-[12px] leading-snug text-snow/55">{HINT[tool]}</p>}
          {tool === "nearest" && map && <NearestPanel map={map} focus={point} onClear={() => setPoint(null)} />}
          {tool === "query" && map && <AreaQueryPanel map={map} target={queryTarget} candidates={candidates} onPick={(c) => { if (c.overlay) setOverlayCand(c); setQueryId(c.id); }} onDraw={(t) => { setTool(t); setDraft([]); setQueryAfterDraw(true); }} bufferM={bufferM} setBufferM={setBufferM} onItem={onItem} layout={queryView.layout} />}
          {tool === "circle" && draft.length === 2 && <div className="mt-2 rounded-lg bg-fg/5 px-2.5 py-2"><span className="text-[11px] uppercase tracking-wide text-snow/45">Radius</span><div className="text-base font-semibold tabular">{fmtDist(circleRadius({ coords: draft }))}</div></div>}
          {(tool === "line" || tool === "polygon") && draft.length > 0 && (
            <div className="mt-2 flex gap-2"><button onClick={finishDraft} className="btn btn-sm btn-mint">Finish ({draft.length})</button><button onClick={() => setDraft((d) => d.slice(0, -1))} className="btn btn-sm btn-ghost">Undo point</button><button onClick={() => setDraft([])} className="btn btn-sm btn-ghost">Cancel</button></div>
          )}
          {tool === "text" && <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 80))} className="dark-field mt-2" placeholder="Label text" />}
          {tool === "marker" && (
            <div className="mt-2 grid grid-cols-3 gap-1">{(["fence", "barricade", "pin"] as MarkerKind[]).map((k) => <button key={k} onClick={() => setMarker(k)} className={`rounded-md px-2 py-1.5 text-xs capitalize ring-1 ${marker === k ? "bg-mint/15 text-mint ring-mint/40" : "ring-line"}`}>{k}</button>)}</div>
          )}
          {measure && <div className="mt-2 rounded-lg bg-fg/5 px-2.5 py-2"><span className="text-[11px] uppercase tracking-wide text-snow/45">{measure.kind === "line" ? "Distance" : "Area"}</span><div className="text-base font-semibold tabular">{meas}</div><div className="mt-1 flex gap-3 text-[11px]"><button onClick={finishMeasure} className="font-medium text-mint">Keep</button><button onClick={() => setMeasure(null)} className="text-snow/50 underline">Cancel</button></div></div>}
          {(tool.startsWith("measure") || tool === "select") && measures.length > 0 && (
            <div className="mt-3" data-testid="measure-list">
              <div className="flex items-center justify-between"><span className="text-[11px] uppercase tracking-wide text-snow/45">Measurements ({measures.length})</span><button onClick={() => { if (confirm("Remove every measurement?")) { setMeasures([]); setSelMeasure(null); } }} className="text-[11px] text-snow/50 underline hover:text-alert" data-testid="measure-clear-all">Clear all</button></div>
              <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto">
                {measures.map((m, i) => (
                  <li key={m.id} className={`group flex items-center gap-2 rounded-lg px-1.5 py-1 ${selMeasure === m.id ? "bg-mint/10 ring-1 ring-mint/30" : "hover:bg-fg/5"}`} data-testid="measure-row">
                    <button onClick={() => { setSelMeasure(m.id); fit(m.pts); if (m.kind === "area" && m.color) setColor(m.color); }} className="min-w-0 flex-1 text-left"><span className="text-[11px] text-snow/45">{m.kind === "line" ? "Distance" : "Area"} {i + 1}</span><span className="block truncate text-[12.5px] font-semibold tabular">{measurementLabel(m)}</span></button>
                    {smart && <button onClick={() => { setQueryId(m.id); pick("query"); }} className="rounded-md px-1.5 py-0.5 text-[11px] text-mint hover:bg-mint/10" title="Query this area">Query</button>}
                    <button onClick={() => { setMeasures((l) => removeMeasurement(l, m.id)); if (selMeasure === m.id) setSelMeasure(null); }} className="grid h-6 w-6 place-items-center rounded-md text-snow/45 hover:bg-alert/15 hover:text-alert" aria-label={`Remove measurement ${i + 1}`}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tool !== "query" && tool !== "nearest" && <>
          <div className="mt-3 flex items-center gap-1.5" aria-label="Colour">
            {PALETTE.map((c) => <button key={c} aria-label={`Colour ${c}`} onClick={() => { setColor(c); if (selected) set(features.map((f) => (f.id === selected.id ? { ...f, color: c } : f))); const sm = measures.find((x) => x.id === selMeasure); if (sm?.kind === "area") setMeasures((l) => l.map((x) => (x.id === sm.id ? { ...x, color: c } : x))); }} className={`h-6 w-6 rounded-full ring-2 ${color === c ? "ring-white" : "ring-transparent"}`} style={{ background: c }} />)}
          </div>

          {selected && (
            <div className="mt-3 rounded-lg bg-fg/5 p-2.5">
              <div className="text-[11px] uppercase tracking-wide text-snow/45">Selected</div>
              <div className="mt-0.5 font-medium">{describe(selected)}</div>
              {(selected.kind === "text" || selected.kind === "polygon" || selected.kind === "circle" || selected.kind === "marker") && (
                <input value={selected.text ?? ""} placeholder={selected.kind === "text" ? "Label" : "Name (optional)"} onChange={(e) => setH((x) => ({ ...x, present: x.present.map((f) => (f.id === selected.id ? { ...f, text: e.target.value.slice(0, 80) } : f)) }))} onFocus={() => setH((x) => commit(x, x.present))} className="dark-field mt-2" />
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={del} className="btn btn-sm btn-ghost !text-alert">Delete</button>
                {selected.coords.length > 2 && <button onClick={() => set(deleteVertex(features, selected.id, selected.coords.length - 1))} className="btn btn-sm btn-ghost">Remove last point</button>}
                <button onClick={() => fit(selected.coords)} className="btn btn-sm btn-ghost">Zoom to</button>
              </div>
            </div>
          )}

          <div className="mt-3">
            <div className="text-[11px] uppercase tracking-wide text-snow/45">Mark an area</div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="State, senatorial district, LGA or town, e.g. Abia North" className="dark-field mt-1" aria-label="Search area" />
            {hits.length > 0 && <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg ring-1 ring-line">{hits.map((x) => <li key={x.id}><button onClick={() => markArea(x.id)} className="block w-full px-2.5 py-1.5 text-left text-[12.5px] hover:bg-fg/5">{x.label}</button></li>)}</ul>}
            <select value="" onPointerDown={loadZones} onFocus={loadZones}
              onChange={(e) => { if (e.target.value) markArea(e.target.value); }} className="dark-field mt-1" aria-label="Senatorial district" data-testid="senatorial-picker">
              <option value="">Or pick a senatorial district (109)…</option>
              {Object.entries((zones ?? []).reduce<Record<string, { id: string; name: string }[]>>((m, z) => { (m[z.state ?? "Other"] ??= []).push(z); return m; }, {})).map(([st, zs]) => (
                <optgroup key={st} label={st}>{zs.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</optgroup>
              ))}
            </select>
            <label className="mt-1 flex items-center gap-2 text-[11px] text-snow/45">Town radius<input type="number" min={1} max={50} value={townKm} onChange={(e) => setTownKm(Math.min(50, Math.max(1, Number(e.target.value) || 5)))} className="dark-field !w-16 !py-0.5" />km</label>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => fileRef.current?.click()} className="btn btn-sm btn-ghost">Import GeoJSON</button>
            <button onClick={exportFile} disabled={!features.length} className="btn btn-sm btn-ghost disabled:opacity-40">Export</button>
            <button onClick={() => { if (!features.length || confirm("Clear the whole drawing?")) api.clear(); }} disabled={!features.length} className="btn btn-sm btn-ghost disabled:opacity-40">Clear</button>
            <input ref={fileRef} type="file" accept=".geojson,.json,application/geo+json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
          </div>
          </>}
          {msg && <p className="mt-2 text-[11.5px] leading-snug text-snow/60">{msg}</p>}
          {children && <div className="mt-3 border-t border-line pt-3">{children(api)}</div>}
        </div>
      )}
    </>
  );
}
