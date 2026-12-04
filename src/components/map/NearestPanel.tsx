"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Map as MlMap, GeoJSONSource } from "maplibre-gl";
import { LocateFixed, Search, X } from "lucide-react";
import type { LngLat } from "@/lib/geo";
import { LANDMARK_ICON, LANDMARK_KINDS, type LandmarkKind } from "@/lib/landmarkKinds";
import type { LandmarkHit } from "@/lib/landmarkSearch";
import { fmtDist } from "@/lib/mapTools";
import { useMapStyle } from "@/lib/client/mapStyle";
import { themeFor } from "@/lib/theme";
import { addLandmarkSymbolLayer, landmarkFeatureProps, landmarkSymbolLayerIds } from "@/lib/map/landmarkSymbols";
import { NEAREST_HOVER_LAYERS, registerHoverSource, resolveNearestFeature } from "@/lib/map/hover";

export type NearFocus = { label: string; at: LngLat };
const FILTERS: { id: string; label: string; kinds: LandmarkKind[] }[] = [
  { id: "all", label: "All", kinds: [] },
  { id: "police", label: "Police", kinds: ["police"] },
  { id: "frsc", label: "FRSC", kinds: ["frsc"] },
  { id: "hospital", label: "Hospitals", kinds: ["hospital"] },
  { id: "health", label: "Health", kinds: ["health", "pharmacy"] },
  { id: "fuel", label: "Fuel", kinds: ["fuel"] },
  { id: "transport", label: "Motor parks", kinds: ["transport"] },
  { id: "government", label: "Government", kinds: ["government"] },
  { id: "school", label: "Schools", kinds: ["school"] },
  { id: "church", label: "Churches", kinds: ["church"] },
  { id: "mosque", label: "Mosques", kinds: ["mosque"] },
];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function KindDot({ kind }: { kind: LandmarkKind }) {
  const ic = LANDMARK_ICON[kind] ?? LANDMARK_ICON.other;
  return <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full" style={{ background: ic.color + "22", color: ic.color }} aria-hidden><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={ic.path} /></svg></span>;
}

/** Nearest landmark tool: the closest landmarks to the selected item or clicked point, a kind filter, and autosuggest search. */
export default function NearestPanel({ map, focus, onClear }: { map: MlMap; focus: NearFocus | null; onClear: () => void }) {
  const [filter, setFilter] = useState("all");
  const [hits, setHits] = useState<LandmarkHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [sugg, setSugg] = useState<LandmarkHit[]>([]);
  const [active, setActive] = useState(-1);
  const [picked, setPicked] = useState<string | null>(null);
  const kinds = useMemo(() => FILTERS.find((f) => f.id === filter)?.kinds ?? [], [filter]);
  const boxRef = useRef<HTMLDivElement>(null);
  const [mapStyle] = useMapStyle();
  const dark = themeFor(mapStyle) === "dark";

  useEffect(() => {
    if (!focus) { setHits(null); return; }
    const ctl = new AbortController(); setBusy(true);
    fetch(`/api/map/landmarks?near=${focus.at[0]},${focus.at[1]}&kinds=${kinds.join(",")}&limit=15`, { signal: ctl.signal })
      .then((r) => r.json()).then((j) => { setHits(j.results ?? []); setBusy(false); }).catch(() => {});
    return () => ctl.abort();
  }, [focus, kinds]);

  useEffect(() => {
    if (q.trim().length < 2) { setSugg([]); return; }
    const ctl = new AbortController();
    const near = focus ? `&near=${focus.at[0]},${focus.at[1]}` : (() => { const c = map.getCenter(); return `&near=${c.lng},${c.lat}`; })();
    const t = setTimeout(() => fetch(`/api/map/landmarks?q=${encodeURIComponent(q)}&kinds=${kinds.join(",")}${near}`, { signal: ctl.signal }).then((r) => r.json()).then((j) => { setSugg(j.results ?? []); setActive(-1); }).catch(() => {}), 180);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, kinds, focus, map]);

  // Draw the focus point, the results and a line to the picked one.
  useEffect(() => {
    const draw = () => {
      if (!map.getStyle()) return;
      if (!map.getSource("tk-near")) {
        map.addSource("tk-near", { type: "geojson", data: EMPTY });
        map.addLayer({ id: "tk-near-link", type: "line", source: "tk-near", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#3DDC97", "line-width": 2, "line-dasharray": [2, 1.5] } });
        map.addLayer({ id: "tk-near-focus", type: "circle", source: "tk-near", filter: ["==", ["get", "focus"], 1], paint: { "circle-radius": 7, "circle-color": "#3DDC97", "circle-opacity": 0.35, "circle-stroke-color": "#3DDC97", "circle-stroke-width": 2 } });
        addLandmarkSymbolLayer(map, { id: "tk-near-lm", source: "tk-near", dark, filter: ["has", "lmKind"] });
      } else {
        addLandmarkSymbolLayer(map, { id: "tk-near-lm", source: "tk-near", dark, filter: ["has", "lmKind"] });
      }
      const fs: GeoJSON.Feature[] = [];
      if (focus) fs.push({ type: "Feature", geometry: { type: "Point", coordinates: focus.at }, properties: { focus: 1, label: focus.label } });
      for (const h of hits ?? []) fs.push({ type: "Feature", geometry: { type: "Point", coordinates: h.at }, properties: { id: h.id, state: h.state, lga: h.lga, distanceM: h.distanceM, ...landmarkFeatureProps(h.name, h.kind, h.id === picked) } });
      const p = (hits ?? []).find((h) => h.id === picked);
      if (focus && p) fs.push({ type: "Feature", geometry: { type: "LineString", coordinates: [focus.at, p.at] }, properties: {} });
      (map.getSource("tk-near") as GeoJSONSource).setData({ type: "FeatureCollection", features: fs });
      registerHoverSource(map, "nearest", NEAREST_HOVER_LAYERS, (feat, layer) => resolveNearestFeature(feat, layer, focus?.label));
    };
    try { draw(); } catch { /* style loading */ }
    map.on("style.load", draw);
    return () => { map.off("style.load", draw); };
  }, [map, focus, hits, picked, dark]);
  useEffect(() => () => { try { registerHoverSource(map, "nearest", [], () => null)(); for (const l of ["tk-near-link", "tk-near-pt", ...landmarkSymbolLayerIds("tk-near-lm"), "tk-near-focus"]) if (map.getLayer(l)) map.removeLayer(l); if (map.getSource("tk-near")) map.removeSource("tk-near"); } catch { /* map gone */ } }, [map]);

  const fly = (h: LandmarkHit) => { setPicked(h.id); map.flyTo({ center: h.at, zoom: Math.max(map.getZoom(), 13), duration: 900 }); };
  const choose = (h: LandmarkHit) => { setQ(""); setSugg([]); setHits((x) => (x?.some((y) => y.id === h.id) ? x : [h, ...(x ?? [])])); fly(h); };

  return (
    <div className="mt-2" data-testid="nearest-panel">
      <div ref={boxRef} className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-snow/40" />
        <input value={q} onChange={(e) => setQ(e.target.value.slice(0, 60))} placeholder="Find a landmark" aria-label="Find a landmark" className="dark-field !pl-8" data-testid="nearest-search" role="combobox" aria-expanded={sugg.length > 0} aria-controls="nearest-sugg" autoComplete="off"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(sugg.length - 1, i + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === "Enter" && sugg[Math.max(0, active)]) { e.preventDefault(); choose(sugg[Math.max(0, active)]!); }
            else if (e.key === "Escape") setSugg([]);
          }} />
        {sugg.length > 0 && (
          <ul id="nearest-sugg" role="listbox" className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-lg bg-night/97 shadow-xl ring-1 ring-line" data-testid="nearest-suggest">
            {sugg.map((h, i) => (
              <li key={h.id} role="option" aria-selected={i === active}><button onClick={() => choose(h)} className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-fg/5 ${i === active ? "bg-fg/10" : ""}`}>
                <KindDot kind={h.kind} /><span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-medium">{h.name}</span><span className="block truncate text-[11px] text-snow/50">{h.kindLabel}{h.lga ? ` · ${h.lga}` : ""}{h.state ? ` · ${h.state}` : ""}</span></span>
                {h.distanceM != null && <span className="shrink-0 text-[11px] tabular text-snow/50">{fmtDist(h.distanceM)}</span>}
              </button></li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Landmark kind">
        {FILTERS.map((f) => <button key={f.id} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id} className={`rounded-full px-2 py-0.5 text-[11px] ring-1 transition ${filter === f.id ? "bg-mint/15 text-mint ring-mint/40" : "text-snow/70 ring-line hover:bg-fg/5"}`}>{f.label}</button>)}
      </div>
      {focus ? (
        <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-fg/5 px-2.5 py-2" data-testid="nearest-focus">
          <LocateFixed className="h-4 w-4 shrink-0 text-mint" /><span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{focus.label}</span>
          <button onClick={onClear} className="rounded-md p-0.5 text-snow/50 hover:text-snow" aria-label="Clear point"><X className="h-3.5 w-3.5" /></button>
        </div>
      ) : <p className="mt-2.5 text-[12px] text-snow/55">Click a vehicle, park or any point on the map.</p>}
      {focus && (
        <ul className="mt-2 space-y-0.5" data-testid="nearest-results">
          {busy && !hits && <li className="text-[12px] text-snow/50">Searching…</li>}
          {hits?.length === 0 && <li className="text-[12px] text-snow/50">No {filter === "all" ? "landmarks" : FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} within 100 km.</li>}
          {hits?.map((h) => (
            <li key={h.id}><button onClick={() => fly(h)} className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-fg/5 ${picked === h.id ? "bg-mint/10 ring-1 ring-mint/30" : ""}`} data-testid="nearest-row">
              <KindDot kind={h.kind} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-medium">{h.name}</span><span className="block truncate text-[11px] text-snow/50">{LANDMARK_KINDS[h.kind]}{h.lga ? ` · ${h.lga}` : ""}{h.phone ? ` · ${h.phone}` : ""}</span></span>
              <span className="shrink-0 text-[12px] font-semibold tabular">{h.distanceM != null ? fmtDist(h.distanceM) : ""}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
