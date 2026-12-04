"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Map as MlMap, GeoJSONSource, MapMouseEvent, LngLatBoundsLike } from "maplibre-gl";
import type { LngLat } from "@/lib/geo";
import { toolbarShift } from "@/lib/toolbarShift";
import {
  PALETTE, commit, deleteVertex, describe, finishFreehand, fmtArea, fmtDist, fromGeoJSON, handlesFor, history, insertVertex, measureArea, measureLine,
  moveVertex, newId, perimeter, redo, toGeoJSON, undo, type History, type MarkerKind, type TFeature,
  circleRadius, circleRing,
} from "@/lib/mapTools";

/**
 * Drawing and measuring toolkit for any MapLibre map: polyline, polygon, freehand, text, fence/barricade markers, colours,
 * select + vertex edit + delete, undo/redo, distance/area measuring, GeoJSON import/export and "mark area" from a
 * state / LGA / town name. Everything runs in the browser on our own geometry code; no map vendor API is used.
 */
export type Tool = "select" | "line" | "circle" | "polygon" | "freehand" | "text" | "marker" | "measure" | "measure-area";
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
];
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
};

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

export default function MapToolkit({ map, storageKey, tools, children, initialOpen = true, onChange, apiRef, top = 12 }: {
  apiRef?: { current: ToolkitApi | null };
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
  const [open, setOpen] = useState(initialOpen);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState(""); const [hits, setHits] = useState<{ id: string; label: string }[]>([]); const [townKm, setTownKm] = useState(5);
  const [zones, setZones] = useState<{ id: string; name: string; state: string | null }[] | null>(null);
  const loadZones = () => { if (!zones) { setZones([]); fetch("/api/areas?level=senatorial").then((r) => r.json()).then((j) => setZones(j.results ?? [])).catch(() => setZones(null)); } };
  const fileRef = useRef<HTMLInputElement>(null);

  const S = useRef({ h, tool, color, marker, label, selId, draft, measure }); S.current = { h, tool, color, marker, label, selId, draft, measure };
  const features = h.present;
  const selected = features.find((f) => f.id === selId) ?? null;
  const set = useCallback((next: TFeature[]) => setH((x) => commit(x, next)), []);

  // Persist the drawing locally so a reload does not lose work.
  useEffect(() => {
    if (!storageKey) return;
    try { const raw = localStorage.getItem(storageKey); if (raw) setH(history(JSON.parse(raw))); } catch { /* ignore */ }
  }, [storageKey]);
  useEffect(() => { if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(features)); } catch { /* full */ } onChange?.(features); }, [features, storageKey, onChange]);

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
    L({ id: "tk-measure-line", type: "line", source: "tk-measure", filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": "#E8EEF6", "line-width": 2, "line-dasharray": [3, 2] } });
    L({ id: "tk-measure-fill", type: "fill", source: "tk-measure", filter: geo("Polygon"), paint: { "fill-color": "#E8EEF6", "fill-opacity": 0.08 } });
    L({ id: "tk-measure-pt", type: "circle", source: "tk-measure", filter: geo("Point"), paint: { "circle-radius": 3.5, "circle-color": "#E8EEF6", "circle-stroke-color": "#0B1426", "circle-stroke-width": 1.5 } });
    L({ id: "tk-measure-label", type: "symbol", source: "tk-measure", filter: ["has", "label"], layout: { "text-field": ["get", "label"], "text-size": 12, "text-offset": [0, -1.3], "text-font": ["Noto Sans Regular"], "text-allow-overlap": true }, paint: { "text-color": "#fff", "text-halo-color": "#0B1426", "text-halo-width": 2 } });
    L({ id: "tk-handle-mid", type: "circle", source: "tk-handles", minzoom: 10, filter: ["==", ["get", "mid"], 1], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1.25, 13, 2, 16, 2.25], "circle-color": "#0B1426", "circle-stroke-color": "#fff", "circle-stroke-width": 1, "circle-opacity": 0.9 } });
    L({ id: "tk-handle", type: "circle", source: "tk-handles", minzoom: 9, filter: ["==", ["get", "mid"], 0], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2, 12, 3, 16, 3.5], "circle-color": "#fff", "circle-stroke-color": "#0B1426", "circle-stroke-width": 1 } });
  }, []);

  const render = useCallback(() => {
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
    const mf: GeoJSON.Feature[] = [];
    if (me) {
      const pts = !me.done && hover ? [...me.pts, hover] : me.pts;
      pts.forEach((p) => mf.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: {} }));
      if (me.kind === "line" && pts.length >= 2) { mf.push({ type: "Feature", geometry: { type: "LineString", coordinates: pts }, properties: {} }); mf.push({ type: "Feature", geometry: { type: "Point", coordinates: pts[pts.length - 1] }, properties: { label: fmtDist(measureLine(pts)) } }); }
      if (me.kind === "area" && pts.length >= 3) { mf.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] }, properties: {} }); mf.push({ type: "Feature", geometry: { type: "Point", coordinates: pts[pts.length - 1] }, properties: { label: fmtArea(measureArea(pts)) } }); }
    }
    (m.getSource("tk-measure") as GeoJSONSource).setData({ type: "FeatureCollection", features: mf });
  }, [map, hover]);
  useEffect(() => { render(); }, [render, h, selId, draft, tool, color, measure]);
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
      if (s.tool.startsWith("measure")) { e.preventDefault(); setMeasure((me) => (me ? { ...me, done: true } : me)); }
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
  }, [map, set, finishDraft]);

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
      if (e.key === "Escape") { setDraft([]); setMeasure(null); setSelId(null); return; }
      if (e.key === "Enter") { finishDraft(); setMeasure((me) => (me ? { ...me, done: true } : me)); return; }
      if (e.key === "Backspace" && s.draft.length) { e.preventDefault(); setDraft((d) => d.slice(0, -1)); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && s.selId) { e.preventDefault(); del(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tl = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (tl && (!tools || tools.includes(tl.id))) { setTool(tl.id); setDraft([]); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [finishDraft, del, tools]);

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
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] as LngLatBoundsLike, { padding: 60, maxZoom: 13, duration: 600 });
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
      setShift(toolbarShift({ widgets, bar: { top: b.top, bottom: Math.max(b.bottom, p?.bottom ?? 0) }, containerWidth: c.width, barWidth: panelRef.current ? 340 : 44 }));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(queue);
    const attach = () => { for (const el of box.querySelectorAll("[data-sc-widget]")) if (!watched.has(el)) { watched.add(el); ro.observe(el); } for (const el of [...watched]) if (!box.contains(el)) { ro.unobserve(el); watched.delete(el); } queue(); };
    ro.observe(box); ro.observe(bar);
    const mo = new MutationObserver(attach);
    mo.observe(box, { childList: true, subtree: true });
    attach();
    return () => { ro.disconnect(); mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [open]);

  const shown = TOOLS.filter((t) => !tools || tools.includes(t.id));
  const meas = measure && (measure.kind === "line" ? `${fmtDist(measureLine(measure.pts))}${measure.done ? "" : " so far"}` : measure.pts.length >= 3 ? `${fmtArea(measureArea(measure.pts))} · perimeter ${fmtDist(perimeter(measure.pts))}` : "Add at least 3 corners");
  const btn = "grid h-9 w-9 place-items-center rounded-lg transition hover:bg-fg/10";
  return (
    <>
      <div ref={barRef} data-sc-avoid="map-tools" data-shift={shift} style={{ top, left: 12 + shift }} className="sc-tk-slide absolute z-[35] flex flex-col gap-1 rounded-xl bg-night/90 p-1 text-snow shadow-xl ring-1 ring-line backdrop-blur" role="toolbar" aria-label="Map tools">
        {shown.map((t) => (
          <button key={t.id} title={`${t.label} (${t.key})`} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => { setTool(t.id); setDraft([]); setOpen(true); }}
            className={`${btn} ${tool === t.id ? "bg-mint/20 text-mint ring-1 ring-mint/40" : "text-snow/80"}`}>
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
          </button>
        ))}
        <span className="mx-1 my-0.5 h-px bg-line" />
        <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!h.past.length} onClick={() => setH(undo)} className={`${btn} disabled:opacity-30`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></svg></button>
        <button title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!h.future.length} onClick={() => setH(redo)} className={`${btn} disabled:opacity-30`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></svg></button>
        <button title={open ? "Hide panel" : "Show panel"} aria-label="Toggle tool panel" onClick={() => setOpen((o) => !o)} className={`${btn} text-snow/60`}><svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8}><path d={open ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg></button>
      </div>
      {open && (
        <div ref={panelRef} data-sc-avoid="map-tools-panel" style={{ top, left: 60 + shift, maxHeight: `calc(100% - ${top + 12}px)` }} className="sc-tk-slide absolute z-[35] w-[290px] overflow-y-auto rounded-xl bg-night/92 p-3 text-[13px] text-snow shadow-xl ring-1 ring-line backdrop-blur">
          <div className="flex items-center justify-between"><b className="font-semibold">{TOOLS.find((t) => t.id === tool)?.label}</b><span className="text-[11px] text-snow/40">{features.length} item{features.length === 1 ? "" : "s"}</span></div>
          <p className="mt-1 text-[12px] leading-snug text-snow/55">{HINT[tool]}</p>
          {tool === "circle" && draft.length === 2 && <div className="mt-2 rounded-lg bg-fg/5 px-2.5 py-2"><span className="text-[11px] uppercase tracking-wide text-snow/45">Radius</span><div className="text-base font-semibold tabular">{fmtDist(circleRadius({ coords: draft }))}</div></div>}
          {(tool === "line" || tool === "polygon") && draft.length > 0 && (
            <div className="mt-2 flex gap-2"><button onClick={finishDraft} className="btn btn-sm btn-mint">Finish ({draft.length})</button><button onClick={() => setDraft((d) => d.slice(0, -1))} className="btn btn-sm btn-ghost">Undo point</button><button onClick={() => setDraft([])} className="btn btn-sm btn-ghost">Cancel</button></div>
          )}
          {tool === "text" && <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 80))} className="dark-field mt-2" placeholder="Label text" />}
          {tool === "marker" && (
            <div className="mt-2 grid grid-cols-3 gap-1">{(["fence", "barricade", "pin"] as MarkerKind[]).map((k) => <button key={k} onClick={() => setMarker(k)} className={`rounded-md px-2 py-1.5 text-xs capitalize ring-1 ${marker === k ? "bg-mint/15 text-mint ring-mint/40" : "ring-line"}`}>{k}</button>)}</div>
          )}
          {measure && <div className="mt-2 rounded-lg bg-fg/5 px-2.5 py-2"><span className="text-[11px] uppercase tracking-wide text-snow/45">{measure.kind === "line" ? "Distance" : "Area"}</span><div className="text-base font-semibold tabular">{meas}</div><button onClick={() => setMeasure(null)} className="mt-1 text-[11px] text-snow/50 underline">Clear measurement</button></div>}

          <div className="mt-3 flex items-center gap-1.5" aria-label="Colour">
            {PALETTE.map((c) => <button key={c} aria-label={`Colour ${c}`} onClick={() => { setColor(c); if (selected) set(features.map((f) => (f.id === selected.id ? { ...f, color: c } : f))); }} className={`h-6 w-6 rounded-full ring-2 ${color === c ? "ring-white" : "ring-transparent"}`} style={{ background: c }} />)}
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
          {msg && <p className="mt-2 text-[11.5px] leading-snug text-snow/60">{msg}</p>}
          {children && <div className="mt-3 border-t border-line pt-3">{children(api)}</div>}
        </div>
      )}
    </>
  );
}
