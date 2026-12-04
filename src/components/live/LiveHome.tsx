"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import type { MapClientConfig } from "@/lib/map/config";
import type { Feed, FeedVehicle } from "@/lib/liveMap";
import { makeTrack, pointAt, sliceTrack, bounds, type Track, type LngLat } from "./track";
import { STATUS_COLOR, KINDS, kindKey, vehicleIcon, chevronIcon } from "./icons";
import { TopBar, Widgets, DetailPanel, Dock, Footer, MapControls, useWidgetState, type Filters, type SearchPick } from "./Panels";
import { setMapStyle, useMapStyle } from "@/lib/client/mapStyle";
import dynamic from "next/dynamic";

const MapToolkit = dynamic(() => import("@/components/map/MapToolkit"), { ssr: false });

if (typeof window !== "undefined") maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const NIGERIA: [LngLat, LngLat] = [[2.6, 4.2], [14.7, 13.9]];
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const colorKey = (v: FeedVehicle) => (v.state && v.state !== "ok" ? v.state : v.status);

interface Anim { base: number; rate: number; ageSec: number; t0: number; from: number; shown: number; routeId: string }

export default function LiveHome({ config, initial, signedIn, drawTools = false }: { config: MapClientConfig; initial: Feed; signedIn: boolean; drawTools?: boolean }) {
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
  const [toolTop, setToolTop] = useState(70);
  useEffect(() => { const f = () => setToolTop(innerWidth < 768 ? 122 : 74); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const [filters, setFilters] = useState<Filters>({ kinds: [], statuses: [], operator: "", routes: true, advisories: true });
  const filtersRef = useRef(filters); filtersRef.current = filters;
  const [note, setNote] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [me, setMe] = useState<LngLat | null>(null);
  const widgets = useWidgetState();
  const [offline, setOffline] = useState(false);

  // Track geometry for every route in the feed (kept across polls).
  useEffect(() => { for (const r of Object.values(feed.routes)) if (!tracks.current.has(r.id)) tracks.current.set(r.id, makeTrack(r.path)); }, [feed.routes]);

  // New snapshot → retarget animations from wherever each vehicle is drawn now, so nothing jumps.
  useEffect(() => {
    const now = performance.now();
    const next = new Map<string, Anim>();
    for (const v of feed.vehicles) {
      const prev = anims.current.get(v.id);
      const shown = prev && prev.routeId === v.routeId ? prev.shown : v.progress;
      const jump = Math.abs(shown - v.progress) > 0.06;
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
    for (const k of KINDS) for (const [ck, col] of Object.entries(STATUS_COLOR)) { const id = `veh-${k}-${ck}`; if (!m.hasImage(id)) m.addImage(id, vehicleIcon(k, col), { pixelRatio: 2 }); }
    const src = (id: string) => { if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: fc([]) }); };
    ["sc-adv", "sc-routes", "sc-sel-done", "sc-sel-todo", "sc-parks", "sc-veh", "sc-me"].forEach(src);
    const halo = dark ? "#07101F" : "#ffffff";
    if (!m.hasImage("sc-chev")) m.addImage("sc-chev", dark ? chevronIcon("#E8EEF6", "rgba(7,16,31,.6)") : chevronIcon("#14213A", "rgba(255,255,255,.75)"), { pixelRatio: 2 });
    m.addLayer({ id: "sc-adv-fill", type: "fill", source: "sc-adv", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.1 } });
    m.addLayer({ id: "sc-adv-line", type: "line", source: "sc-adv", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-dasharray": [2, 2] } });
    m.addLayer({ id: "sc-adv-road", type: "line", source: "sc-adv", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 3.5, "line-opacity": 0.85 } });
    m.addLayer({ id: "sc-adv-pt", type: "circle", source: "sc-adv", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 10, 9, 22], "circle-color": ["get", "color"], "circle-opacity": 0.14, "circle-stroke-color": ["get", "color"], "circle-stroke-width": 1, "circle-stroke-opacity": 0.6 } });
    m.addLayer({ id: "sc-routes", type: "line", source: "sc-routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["case", ["==", ["get", "hl"], 1], "#8FF0C4", dark ? "#7FA3C9" : "#3A5A80"], "line-opacity": ["case", ["==", ["get", "hl"], 1], 0.9, dark ? 0.22 : 0.3], "line-width": ["case", ["==", ["get", "hl"], 1], 2.4, 1.1] } });
    m.addLayer({ id: "sc-sel-todo", type: "line", source: "sc-sel-todo", layout: { "line-cap": "round" }, paint: { "line-color": dark ? "#E8EEF6" : "#14213A", "line-opacity": 0.7, "line-width": 2, "line-dasharray": [1.5, 2] } });
    m.addLayer({ id: "sc-sel-done-glow", type: "line", source: "sc-sel-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3DDC97", "line-opacity": 0.25, "line-width": 9, "line-blur": 3 } });
    m.addLayer({ id: "sc-sel-done", type: "line", source: "sc-sel-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3DDC97", "line-width": 3 } });
    m.addLayer({ id: "sc-parks", type: "circle", source: "sc-parks", minzoom: 7, paint: { "circle-radius": 3.5, "circle-color": dark ? "#C9D4E3" : "#14213A", "circle-stroke-color": halo, "circle-stroke-width": 1.5 } });
    m.addLayer({ id: "sc-parks-label", type: "symbol", source: "sc-parks", minzoom: 10, layout: { "text-field": ["get", "name"], "text-size": 10.5, "text-offset": [0, 1.1], "text-anchor": "top", "text-font": ["Noto Sans Regular"] }, paint: { "text-color": dark ? "#C9D4E3" : "#14213A", "text-halo-color": halo, "text-halo-width": 1.4 } });
    m.addLayer({ id: "sc-veh-sel", type: "circle", source: "sc-veh", filter: ["==", ["get", "sel"], 1], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 15, 12, 24], "circle-color": "#3DDC97", "circle-opacity": 0.18, "circle-stroke-color": "#3DDC97", "circle-stroke-width": 1.5 } });
    m.addLayer({ id: "sc-veh", type: "symbol", source: "sc-veh", layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.62, 7, 0.85, 12, 1.25] }, paint: { "icon-opacity": ["case", ["==", ["get", "mode"], "live"], 1, 0.9] } });
    // Heading chevron shown only for the vehicle under the pointer: offset "ahead" of the icon, rotated with it.
    m.addLayer({ id: "sc-veh-hover", type: "symbol", source: "sc-veh", filter: ["==", ["get", "id"], "__none__"], layout: { "icon-image": "sc-chev", "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-offset": [0, -26], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.8, 12, 1.1] } });
    m.addLayer({ id: "sc-veh-label", type: "symbol", source: "sc-veh", minzoom: 8, layout: { "text-field": ["get", "label"], "text-size": 10.5, "text-offset": [0, 1.9], "text-font": ["Noto Sans Regular"], "text-optional": true }, paint: { "text-color": dark ? "#E8EEF6" : "#14213A", "text-halo-color": halo, "text-halo-width": 1.5 } });
    m.addLayer({ id: "sc-me", type: "circle", source: "sc-me", paint: { "circle-radius": 6, "circle-color": "#4C9BFF", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  }, [style]);

  // Map creation and style switching.
  useEffect(() => {
    if (!el.current) return;
    const url = style === "osm" ? config.fallbackStyleUrl : `${config.styleUrl}?variant=${style}`;
    let fellBack = false, styled = false; // styled: a style has loaded, so later tile errors are not a reason to switch maps
    const m = new maplibregl.Map({ container: el.current, style: url, bounds: NIGERIA, fitBoundsOptions: { padding: 30 }, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, maxBounds: [[-2, 1], [19, 17]] });
    map.current = m;
    const fallback = () => { if (fellBack) return; fellBack = true; setNote("Our map is unreachable, showing public OpenStreetMap."); m.setStyle(config.fallbackStyleUrl); };
    const timer = setTimeout(() => { if (!styled) fallback(); }, 9000);
    m.on("error", (e) => { const msg = String((e as unknown as { error?: { message?: string } }).error?.message ?? ""); if (!styled && /style|fetch|Failed/i.test(msg)) fallback(); });
    m.on("style.load", () => {
      styled = true; clearTimeout(timer);
      const meta = (m.getStyle() as { metadata?: Record<string, string> }).metadata;
      if (style !== "osm" && meta?.["sc:provider"] === "osm-public") setNote("Our map is unreachable, showing public OpenStreetMap.");
      addLayers(m); drawStatic(); drawDynamic(performance.now(), true);
    });
    m.on("click", "sc-veh", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id) { setSelected(String(id)); } });
    m.on("mouseenter", "sc-veh", () => { m.getCanvas().style.cursor = "pointer"; });
    m.on("mousemove", "sc-veh", (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties?.id; if (id && m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], String(id)]); });
    m.on("mouseleave", "sc-veh", () => { m.getCanvas().style.cursor = ""; if (m.getLayer("sc-veh-hover")) m.setFilter("sc-veh-hover", ["==", ["get", "id"], "__none__"]); });
    m.on("dragstart", () => setFollow(false));
    setMapObj(m);
    return () => { clearTimeout(timer); setMapObj(null); m.remove(); map.current = null; };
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
    const sev: Record<string, string> = { high: "#FF5A5F", medium: "#F59E3B", low: "#F5B841" };
    const adv: GeoJSON.Feature[] = !fl.advisories ? [] : f.advisories.flatMap((a): GeoJSON.Feature[] => {
      const color = a.color ?? sev[a.severity];
      if (a.shapes?.features?.length) return a.shapes.features.map((s) => ({ ...s, properties: { id: a.id, color } }));
      if (a.polygon && a.polygon.length >= 3) return [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...a.polygon, a.polygon[0]]] }, properties: { id: a.id, color } }];
      return [{ type: "Feature", geometry: { type: "Point", coordinates: a.center }, properties: { id: a.id, color } }];
    });
    (m.getSource("sc-adv") as GeoJSONSource).setData(fc(adv));
    (m.getSource("sc-parks") as GeoJSONSource).setData(fc(f.parks.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { name: p.name } }))));
  }, [hlRoutes, visible]);
  useEffect(() => { drawStatic(); }, [feed, filters, selected, drawStatic]);

  useEffect(() => {
    const m = map.current; const s = m?.getSource("sc-me") as GeoJSONSource | undefined;
    s?.setData(fc(me ? [{ type: "Feature", geometry: { type: "Point", coordinates: me }, properties: {} }] : []));
  }, [me]);

  // Animation: every frame, move each vehicle along its road from its last known progress at its rate.
  const drawDynamic = useCallback((now: number, force = false) => {
    const m = map.current; if (!m || !m.getSource("sc-veh")) return;
    const f = feedRef.current;
    const feats: GeoJSON.Feature[] = [];
    let selPos: LngLat | null = null, selProg = 0, selRoute: string | null = null;
    for (const v of f.vehicles) {
      const a = anims.current.get(v.id); if (!a) continue;
      const elapsed = (now - a.t0) / 1000;
      const target = Math.min(1, a.base + a.rate * Math.min(a.ageSec + elapsed, a.ageSec + 120));
      const k = Math.min(1, (now - a.t0) / 1400), ease = k * (2 - k);
      let p = a.from + (target - a.from) * ease;
      if (p < a.shown && a.shown - p < 0.004) p = a.shown; // never creep backwards
      a.shown = p;
      if (!visible(v) && v.id !== selRef.current) continue;
      const pos = positionOf(v, v.status === "boarding" ? 0 : p); if (!pos) continue;
      const sel = v.id === selRef.current;
      if (sel) { selPos = pos.p; selProg = p; selRoute = v.routeId; }
      feats.push({ type: "Feature", geometry: { type: "Point", coordinates: pos.p }, properties: { id: v.id, icon: `veh-${kindKey(v.kind)}-${colorKey(v)}`, bearing: pos.bearing, mode: v.mode, sel: sel ? 1 : 0, label: v.code ?? v.plate } });
    }
    (m.getSource("sc-veh") as GeoJSONSource).setData(fc(feats));
    const t = selRoute ? tracks.current.get(selRoute) : null;
    const sv = f.vehicles.find((v) => v.id === selRef.current);
    (m.getSource("sc-sel-done") as GeoJSONSource).setData(fc(t && !sv?.off ? [{ type: "Feature", geometry: { type: "LineString", coordinates: sliceTrack(t, 0, selProg) }, properties: {} }] : []));
    (m.getSource("sc-sel-todo") as GeoJSONSource).setData(fc(t && !sv?.off ? [{ type: "Feature", geometry: { type: "LineString", coordinates: sliceTrack(t, selProg, 1) }, properties: {} }] : []));
    if (selPos && followRef.current && !m.isMoving()) m.easeTo({ center: selPos, duration: force ? 0 : 400 });
  }, [positionOf, visible]);

  useEffect(() => {
    let raf = 0, last = 0;
    const loop = (t: number) => { if (t - last > 33) { last = t; drawDynamic(t); } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [drawDynamic]);

  const sel = feed.vehicles.find((v) => v.id === selected) ?? null;
  const selShown = useCallback(() => (selected ? anims.current.get(selected)?.shown ?? null : null), [selected]);

  const flyToVehicle = useCallback((id: string) => {
    const v = feedRef.current.vehicles.find((x) => x.id === id); const m = map.current; if (!v || !m) return;
    const pos = positionOf(v, v.status === "boarding" ? 0 : anims.current.get(id)?.shown ?? v.progress);
    if (pos) m.flyTo({ center: pos.p, zoom: Math.max(m.getZoom(), 8), duration: 900 });
  }, [positionOf]);

  const fit = useCallback((pts: LngLat[], maxZoom = 10) => {
    const m = map.current; const b = bounds(pts); if (!m || !b) return;
    const wide = window.innerWidth >= 768;
    m.fitBounds(b, { padding: { top: 90, bottom: 110, left: wide ? 340 : 30, right: wide ? 400 : 30 }, maxZoom, duration: 900 });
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

  const toggleDemo = async () => {
    const action = feed.demo ? "remove" : "add";
    setToast(action === "add" ? "Starting the simulation…" : "Stopping the simulation…");
    const r = await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setToast(j.error ?? "The simulation could not be changed."); return; }
    setToast(action === "add" ? `Simulation running: ${j.result?.trips ?? 0} trips on the road.` : "Simulation stopped.");
    const f = await fetch("/api/public/live", { cache: "no-store" }); if (f.ok) setFeed(await f.json());
  };

  return (
    <div className="sc-live fixed inset-0 overflow-hidden bg-deep text-snow">
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      <TopBar feed={feed} signedIn={signedIn} onPick={onPick} />
      {drawTools && mapObj && <MapToolkit map={mapObj} storageKey="sc-tk-live" initialOpen={false} top={toolTop} />}
      <Widgets offsetLeft={drawTools} feed={feed} state={widgets} onRoute={(ids) => { setSelected(null); setHlRoutes(ids); fit(ids.flatMap((id) => feed.routes[id]?.path ?? [])); }} onPlace={(at) => map.current?.flyTo({ center: at, zoom: 9, duration: 1000 })} />
      {sel && (
        <DetailPanel v={sel} delayMin={feed.viewer.delayMin} shown={selShown} follow={follow} onFollow={() => { setFollow((x) => !x); flyToVehicle(sel.id); }}
          onRoute={() => fit(feed.routes[sel.routeId]?.path ?? [])} onClose={() => { setSelected(null); setFollow(false); }} />
      )}
      <MapControls shifted={!!sel} onZoom={(d) => map.current?.zoomTo((map.current?.getZoom() ?? 6) + d, { duration: 250 })} onHome={() => map.current?.fitBounds(NIGERIA, { padding: 30, duration: 800 })}
        onLocate={() => navigator.geolocation?.getCurrentPosition((g) => { const p: LngLat = [g.coords.longitude, g.coords.latitude]; setMe(p); map.current?.flyTo({ center: p, zoom: 10 }); }, () => setToast("Location is blocked in this browser."))}
        onFullscreen={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})} />
      <Dock feed={feed} style={style} setStyle={setStyle} filters={filters} setFilters={setFilters} operators={operators} widgets={widgets} onDemo={toggleDemo} />
      <Footer offline={offline} />
      {note && !(sel && typeof window !== "undefined" && window.innerWidth < 768) && <div className="pointer-events-none absolute bottom-[100px] left-1/2 z-20 max-w-[90vw] -translate-x-1/2 truncate rounded-full bg-amber/95 md:bottom-auto md:top-[76px] px-3 py-1 text-xs font-semibold text-abyss shadow">{note}</div>}
      {toast && <div role="status" className="absolute bottom-[96px] left-1/2 z-40 -translate-x-1/2 rounded-full sc-glass px-4 py-2 text-sm font-medium shadow-xl">{toast}</div>}
    </div>
  );
}
