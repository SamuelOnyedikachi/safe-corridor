"use client";
import { addFrscLayers, setFrscVisible } from "@/components/map/frscLayer";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import type { MapClientConfig } from "@/lib/map/config";
import type { Feed, FeedVehicle } from "@/lib/liveMap";
import { makeTrack, pointAt, sliceTrack, bounds, type Track, type LngLat } from "./track";
import { kindKey, chevronIcon, ensureVehicleImages, mapVehicleIconId, mapVehicleLabel } from "./icons";
import { ensureEntityImages, entityImageId, PARK_SYMBOL_LAYOUT } from "@/lib/map/entityIcons";
import { TopBar, Widgets, DetailPanel, Dock, useWidgetState, WIDGETS, type Filters, type SearchPick } from "./Panels";
import { MapChrome, NIGERIA_BOUNDS } from "@/components/map/MapChrome";
import { MapLegend, TRIP_STATUS_ITEMS } from "@/components/map/MapLegend";
import { setMapStyle, useMapStyle } from "@/lib/client/mapStyle";
import dynamic from "next/dynamic";
import MapHoverCard from "@/components/map/MapHoverCard";
import { attachHoverSink, hoverAdvisory, hoverAmbulance, hoverGeneric, hoverGeofence, hoverPark, hoverRoute, hoverVehicle, LIVE_HOVER_LAYERS, registerHoverSource, type HoverTip } from "@/lib/map/hover";
import { highlightPaint, hostVehicleId } from "@/lib/map/highlight";
import { CisAttributionControl } from "@/lib/client/mapAttribution";
import { persistMapView, readMapView } from "@/lib/client/mapView";
import { layoutVehicles, projectorFromMap, clusterFeatures, leaderFeatures, clusterFromProps, clusterCamera, clusterCirclePaint, clusterLabelLayout, leaderLinePaint } from "@/lib/map/vehicleLayout";
import { replay, replayFromUrl, useReplayField } from "@/lib/client/replayStore";
import { isHomeLiveLayer } from "@/lib/replay/liveLayers";

const ReplayLayer = dynamic(() => import("@/components/replay/ReplayLayer"), { ssr: false });
const ReplayBar = dynamic(() => import("@/components/replay/ReplayBar"), { ssr: false });
/** Live layers switched off while replaying (vehicles, ambulances, zones, advisories, the selected trip, the live route lines). */
const HIDE_LIVE = isHomeLiveLayer;

const MapToolkit = dynamic(() => import("@/components/map/MapToolkit"), { ssr: false });

if (typeof window !== "undefined") maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
interface Anim { base: number; rate: number; ageSec: number; t0: number; from: number; shown: number; routeId: string }

export default function LiveHome({ config, initial, signedIn, drawTools = false, account }: { config: MapClientConfig; initial: Feed; signedIn: boolean; drawTools?: boolean; account?: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [feed, setFeed] = useState<Feed>(initial);
  const feedRef = useRef(feed); feedRef.current = feed;
  const tracks = useRef(new Map<string, Track>());
  const anims = useRef(new Map<string, Anim>());
  const [selected, setSelected] = useState<string | null>(null);
  const selRef = useRef<string | null>(null); selRef.current = selected;
  const [follow, setFollow] = useState(false);
  const followRef = useRef(false); followRef.current = follow;
  const [hlRoutes, setHlRoutes] = useState<string[]>([]);
  const [style] = useMapStyle();
  const setStyle = setMapStyle;
  const [mapObj, setMapObj] = useState<MlMap | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);
  const [toolTop, setToolTop] = useState(70);
  useEffect(() => { const f = () => setToolTop(innerWidth < 768 ? 122 : 74); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const [filters, setFilters] = useState<Filters>({ kinds: [], statuses: [], operator: "", routes: true, advisories: true, frsc: true, zones: initial.viewer.staff ? true : undefined });
  const filtersRef = useRef(filters); filtersRef.current = filters;
  const [legendHidden, setLegendHidden] = useState<string[]>([]);
  const legendHiddenRef = useRef(legendHidden); legendHiddenRef.current = legendHidden;
  const toggleLegend = (key: string) => setLegendHidden((h) => (h.includes(key) ? h.filter((k) => k !== key) : [...h, key]));
  const [note, setNote] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [me, setMe] = useState<LngLat | null>(null);
  const widgets = useWidgetState();
  const [offline, setOffline] = useState(false);
  // Map replay (staff only; the server checks too). Entered from the dock, a shared ?replay= link or a geofence page.
  const canReplay = signedIn && initial.viewer.staff;
  const replaying = useReplayField("active") && canReplay;
  useEffect(() => { if (canReplay) replayFromUrl(); return () => { if (canReplay) replay.exit({ keepUrl: true }); }; }, [canReplay]);
  useEffect(() => { if (replaying) { setSelected(null); setFollow(false); } }, [replaying]);

  // Track geometry for every route in the feed (kept across polls).
  useEffect(() => { for (const r of Object.values(feed.routes)) if (!tracks.current.has(r.id)) tracks.current.set(r.id, makeTrack(r.path)); }, [feed.routes]);

  // New snapshot → retarget animations from wherever each vehicle is drawn now, so nothing jumps.
  useEffect(() => {
    const now = performance.now();
    const next = new Map<string, Anim>();
    for (const v of feed.vehicles) {
      const prev = anims.current.get(v.id);
      const shown = prev && prev.routeId === v.routeId ? prev.shown : v.progress;
      const jump = Math.abs(shown - v.progress) > 0.35; // only a new trip or a reroute snaps; normal gaps are driven
      next.set(v.id, { base: v.progress, rate: v.rate, ageSec: v.ageSec, t0: now, from: jump ? v.progress : shown, shown: jump ? v.progress : shown, routeId: v.routeId });
    }
    anims.current = next;
  }, [feed]);

  // Polling: staff with live access every 4 s, public every 10 s. The server decides what each viewer may see.
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const r = await fetch("/api/public/live", { cache: "no-store" });
          if (r.ok) { const j = (await r.json()) as Feed; if (!stop) { setFeed(j); setOffline(false); } } else setOffline(true);
        } catch { setOffline(true); }
      }
      if (!stop) timer = setTimeout(tick, feedRef.current.viewer.mode === "delayed" ? 10_000 : 4_000);
    };
    timer = setTimeout(tick, feedRef.current.viewer.mode === "delayed" ? 10_000 : 4_000);
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  const visible = useCallback((v: FeedVehicle) => {
    const f = filtersRef.current;
    if (f.kinds.length && !f.kinds.includes(kindKey(v.kind))) return false;
    if (f.statuses.length && !f.statuses.includes(v.status)) return false;
    if (f.operator && v.operator !== f.operator) return false;
    if (legendHiddenRef.current.includes(v.status)) return false;
    return true;
  }, []);

  const positionOf = useCallback((v: FeedVehicle, progress: number): { p: LngLat; bearing: number } | null => {
    if (v.off) return { p: v.off, bearing: 0 };
    const t = tracks.current.get(v.routeId); if (!t) return null;
    const a = pointAt(t, progress);
    if (progress >= 0.999) a.bearing = pointAt(t, 0.995).bearing;
    return a;
  }, []);

  const addLayers = useCallback((m: MlMap) => {
    const dark = style !== "light";
    ensureVehicleImages(m);
    ensureEntityImages(m, { dark, advisoryColors: feedRef.current.advisories.map((a) => a.color).filter((c): c is string => !!c) });
    const src = (id: string) => { if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: fc([]) }); };
    ["sc-gf", "sc-adv", "sc-routes", "sc-sel-done", "sc-sel-todo", "sc-parks", "sc-veh", "sc-veh-leaders", "sc-veh-clusters", "sc-amb", "sc-me"].forEach(src);
    const halo = dark ? "#07101F" : "#ffffff";
    if (!m.hasImage("sc-chev")) m.addImage("sc-chev", dark ? chevronIcon("#E8EEF6", "rgba(7,16,31,.6)") : chevronIcon("#14213A", "rgba(255,255,255,.75)"), { pixelRatio: 2 });
    addFrscLayers(m, dark);
    // Geofences (staff): a faint fill, a thin dashed outline and a hexagon pin at the centre, coloured by zone type. Under advisories and vehicles.
    m.addLayer({ id: "sc-gf-fill", type: "fill", source: "sc-gf", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.07 } });
    m.addLayer({ id: "sc-gf-line", type: "line", source: "sc-gf", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": 0.8, "line-dasharray": [3, 2] } });
    m.addLayer({ id: "sc-gf-icon", type: "symbol", source: "sc-gf", minzoom: 6, filter: ["==", ["geometry-type"], "Point"], layout: { "icon-image": ["get", "icon"], "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 10, 0.85, 14, 1] } });
    m.addLayer({ id: "sc-gf-label", type: "symbol", source: "sc-gf", minzoom: 9, filter: ["==", ["geometry-type"], "Point"], layout: { "text-field": ["get", "name"], "text-size": 10.5, "text-offset": [0, 0.5], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": dark ? "#C9D4E3" : "#14213A", "text-halo-color": dark ? "#07101F" : "#ffffff", "text-halo-width": 1.4 } });
    m.addLayer({ id: "sc-adv-fill", type: "fill", source: "sc-adv", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.1 } });
    m.addLayer({ id: "sc-adv-line", type: "line", source: "sc-adv", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-dasharray": [2, 2] } });
    m.addLayer({ id: "sc-adv-road", type: "line", source: "sc-adv", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3.5, "line-opacity": 0.85 } });
    m.addLayer({ id: "sc-adv-icon", type: "symbol", source: "sc-adv", filter: ["==", ["geometry-type"], "Point"], layout: { "icon-image": ["get", "icon"], "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.7, 10, 0.9, 14, 1.05] } });
    m.addLayer({ id: "sc-routes", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["case", ["==", ["get", "hl"], 1], "#8FF0C4", dark ? "#7FA3C9" : "#3A5A80"], "line-opacity": ["case", ["==", ["get", "hl"], 1], 0.9, dark ? 0.22 : 0.3], "line-width": ["case", ["==", ["get", "hl"], 1], 2.4, 1.1] } });
    m.addLayer({ id: "sc-sel-todo", type: "line", source: "sc-sel-todo", layout: { "line-cap": "round" }, paint: { "line-color": dark ? "#E8EEF6" : "#14213A", "line-opacity": 0.7, "line-width": 2, "line-dasharray": [1.5, 2] } });
    m.addLayer({ id: "sc-sel-done-glow", type: "line", source: "sc-sel-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3DDC97", "line-opacity": 0.25, "line-width": 9, "line-blur": 3 } });
    m.addLayer({ id: "sc-sel-done", type: "line", source: "sc-sel-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3DDC97", "line-width": 3 } });
    m.addLayer({ id: "sc-parks", type: "symbol", source: "sc-parks", minzoom: 7, layout: PARK_SYMBOL_LAYOUT as never });
    m.addLayer({ id: "sc-parks-label", type: "symbol", source: "sc-parks", minzoom: 10, layout: { "text-field": ["get", "name"], "text-size": 10.5, "text-offset": [0, 1.35], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": dark ? "#C9D4E3" : "#14213A", "text-halo-color": halo, "text-halo-width": 1.4 } });
    m.addLayer({ id: "sc-veh-leaders", type: "line", source: "sc-veh-leaders", paint: leaderLinePaint as never });
    m.addLayer({ id: "sc-veh-sel", type: "circle", source: "sc-veh", filter: ["==", ["get", "sel"], 1], paint: highlightPaint({ color: "#3DDC97", kind: "vehicle" }) as never });
    m.addLayer({ id: "sc-veh", type: "symbol", source: "sc-veh", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.62, 7, 0.85, 12, 1.25] }, paint: { "icon-opacity": ["case", ["==", ["get", "mode"], "live"], 1, 0.9] } });
    // Heading chevron shown only for the vehicle under the pointer: offset "ahead" of the icon, rotated with it.
    m.addLayer({ id: "sc-veh-hover", type: "symbol", source: "sc-veh", filter: ["==", ["get", "id"], "__none__"], layout: { "icon-image": "sc-chev", "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-offset": [0, -26], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.8, 12, 1.1] } });
    m.addLayer({ id: "sc-veh-label", type: "symbol", source: "sc-veh", minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 10.5, "text-offset": [0, 1.9], "text-font": ["Noto Sans Regular"], "text-optional": true, "text-allow-overlap": false, "text-padding": 4 }, paint: { "text-color": dark ? "#E8EEF6" : "#14213A", "text-halo-color": halo, "text-halo-width": 1.5 } });
    m.addLayer({ id: "sc-veh-clusters", type: "circle", source: "sc-veh-clusters", paint: clusterCirclePaint as never });
    m.addLayer({ id: "sc-veh-cluster-label", type: "symbol", source: "sc-veh-clusters", layout: { ...clusterLabelLayout, "text-font": ["Noto Sans Regular"] } as never, paint: { "text-color": "#0B1426", "text-halo-color": "#fff", "text-halo-width": 0 } });
    m.addLayer({ id: "sc-amb", type: "symbol", source: "sc-amb", layout: { "icon-image": "veh-ambulance", "icon-rotate": ["coalesce", ["get", "heading"], 0], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.7, 7, 0.9, 12, 1.2] } });
    m.addLayer({ id: "sc-amb-label", type: "symbol", source: "sc-amb", minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 10.5, "text-offset": [0, 1.9], "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": dark ? "#E8EEF6" : "#14213A", "text-halo-color": halo, "text-halo-width": 1.5 } });
    m.addLayer({ id: "sc-me", type: "circle", source: "sc-me", paint: { "circle-radius": 6, "circle-color": "#4C9BFF", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
    registerHoverSource(m, "live", LIVE_HOVER_LAYERS, (feat, layer) => {
      const pr = (feat.properties ?? {}) as Record<string, unknown>;
      const id = String(pr.id ?? "");
      const f = feedRef.current;
      if (layer === "sc-veh-clusters" || layer === "sc-veh-cluster-label") {
        const n = Number(pr.count);
        const worst = String(pr.worst ?? "ok");
        return hoverGeneric(id || "cluster", "Vehicles", `${Number.isFinite(n) ? n : "Several"} in this area`, [worst !== "ok" ? `Includes a ${worst} vehicle` : "Click to zoom in"]);
      }
      if (layer.startsWith("sc-veh") && layer !== "sc-veh-leaders") {
        const v = f.vehicles.find((x) => x.id === id);
        if (!v) return hoverGeneric(`veh:${id}`, "Vehicle", String(pr.label ?? "Vehicle"));
        return hoverVehicle({
          id: v.id, plate: v.plate, code: v.code, operator: v.operator, origin: v.origin, destination: v.destination,
          route: `${v.origin} → ${v.destination}`, status: v.status, state: v.state, speedKph: v.speedKph, ageSec: v.ageSec,
          private: v.private, kind: v.kind,
        });
      }
      if (layer.startsWith("sc-adv")) {
        const a = f.advisories.find((x) => x.id === id);
        return a ? hoverAdvisory({ id: a.id, title: a.name, kind: a.kindLabel || a.kind, severity: a.severity, area: a.area, until: a.until }) : hoverAdvisory({ id, title: "Advisory" });
      }
      if (layer.startsWith("sc-gf")) {
        const g = (f.geofences ?? []).find((x) => x.id === id);
        return hoverGeofence({ id, title: g?.name ?? "Zone", kind: g?.kindLabel, severity: g?.severity, area: g ? `${g.owner} · ${g.hours}` : null, inside: g?.inside ?? null });
      }
      if (layer === "sc-routes") {
        const r = f.routes[id];
        return hoverRoute(id, r ? `${r.origin} → ${r.destination}` : "Route");
      }
      if (layer.startsWith("sc-sel-")) {
        const sel = f.vehicles.find((v) => v.id === selRef.current);
        const title = sel ? `${sel.origin} → ${sel.destination}` : "Route";
        return hoverGeneric(`sel:${layer}`, layer.includes("todo") ? "Remaining" : "Travelled", title);
      }
      if (layer.startsWith("sc-amb")) {
        const a = (f.ambulances ?? []).find((x) => x.id === id);
        return hoverAmbulance(id || "amb", a?.name ?? String(pr.label ?? "Ambulance"), a?.status ?? (typeof pr.status === 'string' ? pr.status : undefined), a?.sub ?? null);
      }
      if (layer.startsWith("sc-park")) return hoverPark(id || String(pr.id ?? pr.name ?? "park"), String(pr.name ?? "Motor park"));
      if (layer === "sc-me") return hoverGeneric("me", "You", "Your location");
      return null;
    });
  }, [style]);

  // Map creation and style switching.
  useEffect(() => {
    if (!el.current) return;
    const url = style === "osm" ? config.fallbackStyleUrl : `${config.styleUrl}?variant=${style}`;
    let fellBack = false, styled = false; // styled: a style has loaded, so later tile errors are not a reason to switch maps
    // The tab's shared map view (same place and zoom as the control room or the last map page); Nigeria on a first visit.
    const saved = readMapView();
    const m = new maplibregl.Map({ container: el.current, style: url, ...(saved ? { center: saved.center, zoom: saved.zoom, bearing: saved.bearing, pitch: saved.pitch } : { bounds: NIGERIA_BOUNDS, fitBoundsOptions: { padding: 30 } }), attributionControl: false, dragRotate: true, pitchWithRotate: true, touchPitch: true, maxPitch: 60, maxBounds: [[-2, 1], [19, 17]] });
    map.current = m;
    m.addControl(new CisAttributionControl(), "bottom-right");
    const detachView = persistMapView(m);
    const detachHover = attachHoverSink(m, setHoverTip);
    const fallback = () => { if (fellBack) return; fellBack = true; setNote("Map unreachable. Showing OpenStreetMap."); m.setStyle(config.fallbackStyleUrl); };
    const timer = setTimeout(() => { if (!styled) fallback(); }, 9000);
    m.on("error", (e) => { const msg = String((e as unknown as { error?: { message?: string } }).error?.message ?? ""); if (!styled && /style|fetch|Failed/i.test(msg)) fallback(); });
    m.on("style.load", () => {
      styled = true; clearTimeout(timer);
      const meta = (m.getStyle() as { metadata?: Record<string, string> }).metadata;
      if (style !== "osm" && meta?.["sc:provider"] === "osm-public") setNote("Map unreachable. Showing OpenStreetMap.");
      addLayers(m); drawStatic(); drawDynamic(performance.now(), true);
    });
    m.on("click", "sc-veh-clusters", (e: MapLayerMouseEvent) => {
      const f0 = e.features?.[0]; const p = (f0?.properties ?? {}) as Record<string, unknown>;
      const cam = clusterFromProps(p);
      if (!cam || !f0 || f0.geometry.type !== "Point") return;
      const [lon, lat] = f0.geometry.coordinates as [number, number];
      const view = clusterCamera({ ...cam, lon, lat }, m.getZoom());
      if ("bounds" in view) m.fitBounds(view.bounds, { padding: 80, maxZoom: 16, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
      else m.easeTo({ center: view.center, zoom: view.zoom, duration: 500, bearing: m.getBearing(), pitch: m.getPitch() });
    });
    m.on("mouseenter", "sc-veh-clusters", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mouseleave", "sc-veh-clusters", () => { m.getCanvas().style.cursor = ""; });
    m.on("click", "sc-veh", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id) { setSelected(String(id)); } });
    m.on("mouseenter", "sc-veh", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mousemove", "sc-veh", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id && m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], String(id)]); });
    m.on("mouseleave", "sc-veh", () => { m.getCanvas().style.cursor = ""; if (m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], "__none__"]); });
    m.on("dragstart", () => setFollow(false));
    setMapObj(m);
    return () => { clearTimeout(timer); detachView(); detachHover(); setMapObj(null); setHoverTip(null); m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, config.styleUrl, config.fallbackStyleUrl]);

  // Routes, advisories and parks change only with a new snapshot or filter.
  const drawStatic = useCallback(() => {
    const m = map.current; if (!m || !m.getSource("sc-routes")) return;
    const f = feedRef.current, fl = filtersRef.current;
    const used = new Set(f.vehicles.filter((v) => visible(v) && v.status !== "arrived").map((v) => v.routeId));
    const sel = f.vehicles.find((v) => v.id === selRef.current);
    const hl = new Set([...hlRoutes, ...(sel ? [sel.routeId] : [])]);
    const routeFeats = fl.routes ? Object.values(f.routes).filter((r) => used.has(r.id) || hl.has(r.id)).map((r) => ({ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: r.path }, properties: { id: r.id, hl: hl.has(r.id) && !sel ? 1 : 0 } })) : [];
    (m.getSource("sc-routes") as GeoJSONSource).setData(fc(routeFeats));
    setFrscVisible(m, fl.frsc !== false);
    const sev: Record<string, string> = { high: "#FF5A5F", medium: "#F59E3B", low: "#F5B841" };
    const adv: GeoJSON.Feature[] = !fl.advisories ? [] : f.advisories.flatMap((a): GeoJSON.Feature[] => {
      const color = a.color ?? sev[a.severity];
      const icon = entityImageId("advisory", color);
      if (a.shapes?.features?.length) return a.shapes.features.map((s) => ({ ...s, properties: { id: a.id, color, icon } }));
      if (a.polygon && a.polygon.length >= 3) return [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...a.polygon, a.polygon[0]]] }, properties: { id: a.id, color, icon } }];
      return [{ type: "Feature", geometry: { type: "Point", coordinates: a.center }, properties: { id: a.id, color, icon } }];
    });
    (m.getSource("sc-adv") as GeoJSONSource).setData(fc(adv));
    const gf: GeoJSON.Feature[] = !fl.zones ? [] : (f.geofences ?? []).flatMap((g): GeoJSON.Feature[] => [
      { type: "Feature", geometry: { type: "Polygon", coordinates: [[...g.polygon, g.polygon[0]]] }, properties: { id: g.id, color: g.color } },
      { type: "Feature", geometry: { type: "Point", coordinates: g.center }, properties: { id: g.id, color: g.color, name: g.name, icon: entityImageId("geofence", g.color) } },
    ]);
    if (m.getSource("sc-gf")) (m.getSource("sc-gf") as GeoJSONSource).setData(fc(gf));
    (m.getSource("sc-parks") as GeoJSONSource).setData(fc(f.parks.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { id: "id" in p && p.id ? p.id : p.name, name: p.name } }))));
  }, [hlRoutes, visible]);
  useEffect(() => { drawStatic(); }, [feed, filters, selected, legendHidden, drawStatic]);

  useEffect(() => {
    const m = map.current; const s = m?.getSource("sc-me") as GeoJSONSource | undefined;
    s?.setData(fc(me ? [{ type: "Feature", geometry: { type: "Point", coordinates: me }, properties: {} }] : []));
  }, [me]);

  // Animation: every frame, move each vehicle along its road from its last known progress at its rate.
  const drawDynamic = useCallback((now: number, force = false) => {
    const m = map.current; if (!m || !m.getSource("sc-veh")) return;
    const f = feedRef.current;
    const pending: { v: typeof f.vehicles[number]; p: LngLat; bearing: number; sel: boolean }[] = [];
    let selPos: LngLat | null = null, selProg = 0, selRoute: string | null = null;
    const bb = m.getBounds(), padX = (bb.getEast() - bb.getWest()) * 0.15, padY = (bb.getNorth() - bb.getSouth()) * 0.15;
    const inView = (p: LngLat) => p[0] > bb.getWest() - padX && p[0] < bb.getEast() + padX && p[1] > bb.getSouth() - padY && p[1] < bb.getNorth() + padY;
    for (const v of f.vehicles) {
      const a = anims.current.get(v.id); if (!a) continue;
      const elapsed = (now - a.t0) / 1000;
      const target = Math.min(1, a.base + a.rate * Math.min(a.ageSec + elapsed, a.ageSec + 120));
      const k = Math.min(1, (now - a.t0) / (f.viewer.mode === "delayed" ? 8000 : 3500)), ease = k * (2 - k); // catch up over about one poll
      let p = a.from + (target - a.from) * ease;
      if (p < a.shown && a.shown - p < 0.004) p = a.shown; // never creep backwards
      a.shown = p;
      if (!visible(v) && v.id !== selRef.current) continue;
      const pos = positionOf(v, v.status === "boarding" ? 0 : p); if (!pos) continue;
      const sel = v.id === selRef.current;
      if (!sel && !inView(pos.p)) continue; // off screen: kept up to date, not drawn
      if (sel) { selPos = pos.p; selProg = p; selRoute = v.routeId; }
      pending.push({ v, p: pos.p, bearing: pos.bearing, sel });
    }
    const ambs = (f.ambulances ?? []).map((a) => ({ id: a.id, lon: a.lon, lat: a.lat, status: a.status, kind: "ambulance" as const }));
    const laid = layoutVehicles(projectorFromMap(m), [
      ...pending.map(({ v, p }) => ({ id: v.id, lon: p[0], lat: p[1], status: v.status, state: v.state, atPark: v.status === "boarding" || v.status === "arrived", kind: "vehicle" as const })),
      ...ambs,
    ], f.parks, { followId: followRef.current ? selRef.current : null });
    const byId = new Map(laid.vehicles.map((x) => [x.id, x]));
    const feats: GeoJSON.Feature[] = pending.flatMap(({ v, p, bearing, sel }) => {
      const pl = byId.get(v.id); if (!pl) return [];
      return [{ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [pl.lon, pl.lat] }, properties: { id: v.id, icon: mapVehicleIconId(v), bearing, mode: v.mode, sel: sel ? 1 : 0, label: mapVehicleLabel(v), private: v.private ? 1 : 0, trueLon: p[0], trueLat: p[1] } }];
    });
    (m.getSource("sc-veh") as GeoJSONSource).setData(fc(feats));
    if (m.getSource("sc-veh-clusters")) (m.getSource("sc-veh-clusters") as GeoJSONSource).setData(fc(clusterFeatures(laid.clusters)));
    if (m.getSource("sc-veh-leaders")) (m.getSource("sc-veh-leaders") as GeoJSONSource).setData(fc(leaderFeatures(laid.leaders)));
    if (m.getSource("sc-amb")) (m.getSource("sc-amb") as GeoJSONSource).setData(fc((f.ambulances ?? []).flatMap((a) => {
      const pl = byId.get(a.id);
      const lon = pl?.lon ?? a.lon, lat = pl?.lat ?? a.lat;
      return [{ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [lon, lat] }, properties: { id: a.id, label: a.name, status: a.status, heading: a.heading ?? 0, sub: a.sub ?? "" } }];
    })));
    const t = selRoute ? tracks.current.get(selRoute) : null;
    const sv = f.vehicles.find((v) => v.id === selRef.current);
    (m.getSource("sc-sel-done") as GeoJSONSource).setData(fc(t && !sv?.off ? [{ type: "Feature", geometry: { type: "LineString", coordinates: sliceTrack(t, 0, selProg) }, properties: {} }] : []));
    (m.getSource("sc-sel-todo") as GeoJSONSource).setData(fc(t && !sv?.off ? [{ type: "Feature", geometry: { type: "LineString", coordinates: sliceTrack(t, selProg, 1) }, properties: {} }] : []));
    if (selPos && followRef.current && !m.isMoving()) m.easeTo({ center: selPos, duration: force ? 0 : 400 });
  }, [positionOf, visible]);

  useEffect(() => {
    let raf = 0, last = 0;
    const loop = (t: number) => { if (document.visibilityState === "visible" && t - last > 40) { last = t; drawDynamic(t); } raf = requestAnimationFrame(loop); }; // about 25 frames a second, paused in a background tab
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [drawDynamic]);

  const sel = feed.vehicles.find((v) => v.id === selected) ?? null;
  // Nearest landmark starts from the selected vehicle (its position when it was picked).
  const toolFocus = useMemo(() => {
    if (!sel) return null;
    const pos = positionOf(sel, sel.status === "boarding" ? 0 : anims.current.get(sel.id)?.shown ?? sel.progress);
    return pos ? { label: `${sel.plate || "Vehicle"} · ${sel.operator}`, at: pos.p } : null;
  }, [sel?.id, positionOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const selShown = useCallback(() => (selected ? anims.current.get(selected)?.shown ?? null : null), [selected]);

  const flyToVehicle = useCallback((id: string) => {
    const v = feedRef.current.vehicles.find((x) => x.id === id); const m = map.current; if (!v || !m) return;
    const pos = positionOf(v, v.status === "boarding" ? 0 : anims.current.get(id)?.shown ?? v.progress);
    if (pos) m.flyTo({ center: pos.p, zoom: Math.max(m.getZoom(), 8), duration: 900 });
  }, [positionOf]);

  const fit = useCallback((pts: LngLat[], maxZoom = 10) => {
    const m = map.current; const b = bounds(pts); if (!m || !b) return;
    const wide = window.innerWidth >= 768;
    m.fitBounds(b, { padding: { top: 90, bottom: 110, left: wide ? 340 : 30, right: wide ? 400 : 30 }, maxZoom, duration: 900, bearing: m.getBearing(), pitch: m.getPitch() });
  }, []);

  const onPick = useCallback(async (p: SearchPick) => {
    setHlRoutes([]);
    if (p.type === "vehicle") { setSelected(p.id); flyToVehicle(p.id); return; }
    if (p.type === "code") {
      const r = await fetch(`/api/public/lookup?code=${encodeURIComponent(p.id)}`).then((x) => x.json()).catch(() => ({ id: null }));
      if (r.id) { setSelected(r.id); flyToVehicle(r.id); } else if (r.error) setToast(r.error); else { const c = p.id.toUpperCase().replace(/^SC-?/, ""); location.href = `/status/SC-${c}`; }
      return;
    }
    setSelected(null);
    if (p.type === "place") { map.current?.flyTo({ center: p.at!, zoom: p.zoom ?? 10, duration: 1000 }); return; }
    if (p.type === "route") { setHlRoutes(p.routeIds!); fit(p.routeIds!.flatMap((id) => feedRef.current.routes[id]?.path ?? [])); return; }
    if (p.type === "operator") {
      const vs = feedRef.current.vehicles.filter((v) => v.operator === p.id);
      fit(vs.map((v) => positionOf(v, v.progress)?.p).filter(Boolean) as LngLat[], 9);
    }
  }, [fit, flyToVehicle, positionOf]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { const id = new URLSearchParams(location.search).get("v"); if (id) { setSelected(id); setTimeout(() => flyToVehicle(id), 1500); } }, [flyToVehicle]);
  useEffect(() => { if (selected && !feed.vehicles.some((v) => v.id === selected)) setSelected(null); }, [feed, selected]);

  const operators = useMemo(() => [...new Set(feed.vehicles.map((v) => v.operator))].sort(), [feed.vehicles]);

  return (
    <div className="sc-live fixed inset-0 overflow-hidden bg-deep text-snow">
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      <MapHoverCard tip={hoverTip} />
      <TopBar feed={feed} signedIn={signedIn} onPick={onPick} account={account} />
      {replaying && mapObj && <ReplayLayer map={mapObj} hide={HIDE_LIVE} dark={style !== "light"} />}
      {replaying && <div className="pointer-events-none absolute inset-0 z-[5] ring-2 ring-inset ring-amber/30" aria-hidden />}
      {drawTools && mapObj && <MapToolkit map={mapObj} storageKey="sc-tk-live" initialOpen={false} top={toolTop} bottom={replaying ? 150 : 104} smart={signedIn} focus={toolFocus}
        onItem={(it) => {
          const id = hostVehicleId(it);
          if (!id) { setSelected(null); return; }
          if (feedRef.current.vehicles.some((x) => x.id === id)) { setSelected(id); flyToVehicle(id); return true; }
        }} />}
      {!replaying && <Widgets feed={feed} state={widgets} onRoute={(ids) => { setSelected(null); setHlRoutes(ids); fit(ids.flatMap((id) => feed.routes[id]?.path ?? [])); }} onPlace={(at) => map.current?.flyTo({ center: at, zoom: 9, duration: 1000 })} onVehicle={(id) => { setSelected(id); flyToVehicle(id); }} />}
      {sel && !replaying && (
        <DetailPanel v={sel} delayMin={feed.viewer.delayMin} shown={selShown} follow={follow} onFollow={() => { setFollow((x) => !x); flyToVehicle(sel.id); }}
          onRoute={() => fit(feed.routes[sel.routeId]?.path ?? [])} onClose={() => { setSelected(null); setFollow(false); }} />
      )}
      {widgets.ready && !widgets.closed.includes("legend") && (
        <MapLegend testId="live-legend" onClose={() => widgets.close("legend")}
          items={TRIP_STATUS_ITEMS} hidden={legendHidden} onToggle={toggleLegend} />
      )}
      <MapChrome map={mapObj} shifted={!!sel} offline={offline} onLocate={setMe} onLocateError={() => setToast("Location is blocked in this browser.")} dock={
        replaying ? <ReplayBar /> : <Dock feed={feed} style={style} setStyle={setStyle} filters={filters} setFilters={setFilters} operators={operators} widgets={widgets} widgetList={[...WIDGETS, { id: "legend", title: "Map legend", icon: "layers" }]} onReplay={canReplay ? () => replay.enter() : undefined} />
      } />
      {note && !replaying && !(sel && typeof window !== "undefined" && window.innerWidth < 768) && <div className="pointer-events-none absolute bottom-[100px] left-1/2 z-20 max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-amber/95 md:bottom-auto md:top-[76px] px-3 py-1 text-xs font-semibold text-abyss shadow">{note}</div>}
      {toast && <div role="status" className="absolute bottom-[96px] left-1/2 z-40 -translate-x-1/2 rounded-full sc-glass px-4 py-2 text-sm font-medium shadow-xl">{toast}</div>}
    </div>
  );
}
