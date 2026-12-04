"use client";
import { NavIcon } from "@/components/nav/Icon";
import { useRef, useState, useTransition } from "react";
import type { Map as MlMap } from "maplibre-gl";
import MapView, { type LngLat } from "@/components/MapView";
import MapToolkit, { type ToolkitApi } from "@/components/map/MapToolkit";
import type { MapClientConfig } from "@/lib/map/config";
import { fromGeoJSON, newId, type TFeature } from "@/lib/mapTools";
import { endAdvisory, saveAdvisory, saveCorridor, toggleCorridor } from "./actions";

type Cor = { id: string; name: string; severity: "low" | "medium" | "high"; polygon: LngLat[]; signalLossMin: number; longStopMin: number; activeFromHour: number | null; activeToHour: number | null; active: boolean; version: number; notes: string | null };
export type Adv = { id: string; kind: string; title: string; details: string | null; severity: "low" | "medium" | "high"; isPublic: boolean; area: string | null; expiresAt: string | null; live: boolean; shapes: unknown; by: string | null; updatedAt: string };
const KINDS: [string, string][] = [["roadblock", "Roadblock"], ["flood", "Flooding"], ["closure", "Road closed"], ["construction", "Roadworks"], ["security", "Security alert"], ["other", "Other"]];
const KIND_COLOR: Record<string, string> = { roadblock: "#F59E3B", flood: "#4EA8FF", closure: "#FF5A5F", construction: "#F5B841", security: "#E5484D", other: "#A78BFA" };
const blankZone = { name: "", severity: "high" as Cor["severity"], signalLossMin: 10, longStopMin: 10, activeFromHour: null as number | null, activeToHour: null as number | null, notes: "" };
const blankAdv = { kind: "roadblock", title: "", details: "", severity: "medium" as Adv["severity"], isPublic: true, expiresInHours: 12 as number | null };
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function CorridorEditor({ config, corridors, routes, advisories, canZones, initialTab }: {
  config: MapClientConfig; corridors: Cor[]; routes: { id: string; path: LngLat[] }[]; advisories: Adv[]; canZones: boolean; initialTab: "zones" | "advisories";
}) {
  const [tab, setTab] = useState(initialTab);
  const [map, setMap] = useState<MlMap | null>(null);
  const api = useRef<ToolkitApi | null>(null);
  const [zoneEdit, setZoneEdit] = useState<string | null>(null);
  const [zone, setZone] = useState({ ...blankZone });
  const [advEdit, setAdvEdit] = useState<string | null>(null);
  const [adv, setAdv] = useState({ ...blankAdv });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [fit, setFit] = useState<LngLat[] | null>(null);
  const [showEnded, setShowEnded] = useState(false);

  const editZone = (c: Cor) => {
    setTab("zones"); setZoneEdit(c.id); setErr(null); setOk(null);
    setZone({ name: c.name, severity: c.severity, signalLossMin: c.signalLossMin, longStopMin: c.longStopMin, activeFromHour: c.activeFromHour, activeToHour: c.activeToHour, notes: c.notes ?? "" });
    const f: TFeature = { id: newId(), kind: "polygon", coords: c.polygon, color: c.severity === "high" ? "#FF5A5F" : c.severity === "medium" ? "#F59E3B" : "#F5B841", text: c.name };
    api.current?.load([f]); api.current?.select(f.id);
  };
  const zonePolygon = (): LngLat[] | null => {
    const a = api.current; if (!a) return null;
    const sel = a.selected?.kind === "polygon" ? a.selected : null;
    const polys = a.features.filter((f) => f.kind === "polygon");
    return (sel ?? (polys.length === 1 ? polys[0] : null))?.coords ?? null;
  };
  const saveZone = () => start(async () => {
    setErr(null); setOk(null);
    const poly = zonePolygon();
    if (!poly) { setErr("Select one polygon on the map (draw it, or use “Mark an area”)."); return; }
    const r = await saveCorridor({ id: zoneEdit && zoneEdit !== "new" ? zoneEdit : undefined, ...zone, polygon: poly, notes: zone.notes || undefined });
    if (r.error) setErr(r.error); else { setZoneEdit(null); api.current?.clear(); setOk("Risk zone saved. Alarm rules use it from the next position report."); }
  });

  const editAdv = (a: Adv) => {
    setTab("advisories"); setAdvEdit(a.id); setErr(null); setOk(null);
    const left = a.expiresAt ? Math.max(1, Math.round((new Date(a.expiresAt).getTime() - Date.now()) / 3_600_000)) : null;
    setAdv({ kind: a.kind, title: a.title, details: a.details ?? "", severity: a.severity, isPublic: a.isPublic, expiresInHours: left });
    api.current?.load(fromGeoJSON(a.shapes, KIND_COLOR[a.kind]).features);
  };
  const saveAdv = () => start(async () => {
    setErr(null); setOk(null);
    const shapes = api.current?.geojson();
    const r = await saveAdvisory({ id: advEdit && advEdit !== "new" ? advEdit : undefined, ...adv, kind: adv.kind as "other", details: adv.details || undefined, shapes });
    if (r.error) setErr(r.error); else { setAdvEdit(null); setAdv({ ...blankAdv }); api.current?.clear(); setOk(adv.isPublic ? "Advisory is live for staff now, and on the public map as a rough location." : "Advisory is live for staff."); }
  });

  const num = (k: keyof typeof zone, v: string) => setZone((f) => ({ ...f, [k]: v === "" ? null : Number(v) }));
  const live = advisories.filter((a) => a.live), ended = advisories.filter((a) => !a.live);
  const tabBtn = (id: typeof tab, label: string, n: number) => <button onClick={() => { setTab(id); setErr(null); setOk(null); }} className={`flex-1 rounded-lg px-3 py-1.5 text-[13px] font-medium ${tab === id ? "bg-fg/10 text-snow" : "text-snow/55 hover:text-snow"}`}>{label} <span className="text-snow/40">{n}</span></button>;

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[380px] shrink-0 overflow-y-auto border-r border-line bg-panel p-4 text-snow">
        <div className="mb-3 flex gap-1 rounded-xl bg-night p-1 ring-1 ring-line">{tabBtn("advisories", "Live advisories", live.length)}{tabBtn("zones", "Risk zones", corridors.length)}</div>
        {ok && <p className="mb-3 rounded-lg bg-mint/10 px-3 py-2 text-xs text-mint ring-1 ring-mint/30">{ok}</p>}

        {tab === "advisories" && (<>
          <div className="mb-3 flex items-center justify-between"><h1 data-testid="page-heading" className="flex items-center gap-2 font-semibold"><NavIcon name="Siren" size="sm" />Live advisories</h1>{!advEdit && <button onClick={() => { setAdvEdit("new"); setAdv({ ...blankAdv }); api.current?.clear(); setOk(null); }} className="btn btn-safe !py-1.5 text-xs">New advisory</button>}</div>
          {advEdit ? (
            <div className="space-y-3 rounded-xl bg-night p-3 ring-1 ring-line">
              <p className="text-xs text-snow/60">Draw the affected road or area with the tools on the map. Every line, shape and marker in the drawing is saved with the advisory.</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>Type<select value={adv.kind} onChange={(e) => setAdv({ ...adv, kind: e.target.value })} className="dark-field mt-1">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label>Severity<select value={adv.severity} onChange={(e) => setAdv({ ...adv, severity: e.target.value as Adv["severity"] })} className="dark-field mt-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
              </div>
              <input value={adv.title} onChange={(e) => setAdv({ ...adv, title: e.target.value })} placeholder="Title, e.g. Flooded section near Koton Karfe" className="dark-field" />
              <textarea value={adv.details} onChange={(e) => setAdv({ ...adv, details: e.target.value })} placeholder="Details for staff (not shown to the public)" rows={2} className="dark-field" />
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>Ends<select value={adv.expiresInHours ?? ""} onChange={(e) => setAdv({ ...adv, expiresInHours: e.target.value ? Number(e.target.value) : null })} className="dark-field mt-1">
                  {[2, 6, 12, 24, 48, 72, 168].map((h) => <option key={h} value={h}>in {h < 24 ? `${h} hours` : `${h / 24} day${h > 24 ? "s" : ""}`}</option>)}
                  {adv.expiresInHours && ![2, 6, 12, 24, 48, 72, 168].includes(adv.expiresInHours) && <option value={adv.expiresInHours}>in {adv.expiresInHours} hours</option>}
                  <option value="">when ended by hand</option>
                </select></label>
                <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={adv.isPublic} onChange={(e) => setAdv({ ...adv, isPublic: e.target.checked })} /> Show on public map</label>
              </div>
              <p className="text-[11px] text-snow/45">The public sees the type, title and the nearest towns at a point rounded to about 2 km. The drawing and details stay staff-only.</p>
              {err && <p className="text-xs text-alert">{err}</p>}
              <div className="flex gap-2"><button disabled={pending} onClick={saveAdv} className="btn btn-safe flex-1">{advEdit === "new" ? "Publish advisory" : "Save changes"}</button><button onClick={() => { setAdvEdit(null); setErr(null); api.current?.clear(); }} className="btn btn-ghost">Cancel</button></div>
            </div>
          ) : null}
          <ul className="mt-3 space-y-2">
            {live.length === 0 && <li className="text-[13px] text-snow/50">No live advisories.</li>}
            {(showEnded ? [...live, ...ended] : live).map((a) => (
              <li key={a.id} className={`rounded-lg p-3 ring-1 ring-line ${a.live ? "bg-night" : "bg-night/40 opacity-60"}`}>
                <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[a.kind] }} /><b className="text-sm">{a.title}</b><span className="ml-auto text-[11px] text-snow/45">{a.isPublic ? "Public" : "Staff only"}</span></div>
                <p className="mt-1 text-xs text-snow/60">{KINDS.find((k) => k[0] === a.kind)?.[1]} · {a.area}{a.live ? (a.expiresAt ? ` · until ${fmt(a.expiresAt)}` : " · until ended") : " · ended"}</p>
                <p className="text-[11px] text-snow/40">Updated {fmt(a.updatedAt)}{a.by ? ` by ${a.by}` : ""}</p>
                <div className="mt-2 flex gap-3 text-xs">
                  <button onClick={() => setFit(fromGeoJSON(a.shapes).features.flatMap((f) => f.coords))} className="underline">Show</button>
                  {a.live && <button onClick={() => editAdv(a)} className="underline">Edit</button>}
                  {a.live && <button onClick={() => { if (confirm("End this advisory now?")) start(async () => { await endAdvisory(a.id); }); }} className="ml-auto underline">End now</button>}
                </div>
              </li>
            ))}
          </ul>
          {ended.length > 0 && <button onClick={() => setShowEnded((s) => !s)} className="mt-2 text-xs text-snow/50 underline">{showEnded ? "Hide" : "Show"} {ended.length} ended</button>}
        </>)}

        {tab === "zones" && (<>
          <div className="mb-3 flex items-center justify-between"><h1 data-testid="page-heading" className="flex items-center gap-2 font-semibold"><NavIcon name="ShieldAlert" size="sm" />Risk zones</h1>{canZones && !zoneEdit && <button onClick={() => { setZoneEdit("new"); setZone({ ...blankZone }); api.current?.clear(); setOk(null); }} className="btn btn-safe !py-1.5 text-xs">New zone</button>}</div>
          <p className="mb-3 text-xs leading-relaxed text-snow/55">Standing zones with stricter alarms (silence and stop timers). Use live advisories for things that change by the hour.</p>
          {zoneEdit ? (
            <div className="space-y-3 rounded-xl bg-night p-3 ring-1 ring-line">
              <p className="text-xs text-snow/60">Draw a polygon with the map tools, or search a state, LGA or town under “Mark an area”. The selected polygon becomes the zone.</p>
              <input value={zone.name} onChange={(e) => setZone({ ...zone, name: e.target.value })} placeholder="Name, e.g. Okene–Lokoja stretch" className="dark-field" />
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>Severity<select value={zone.severity} onChange={(e) => setZone({ ...zone, severity: e.target.value as Cor["severity"] })} className="dark-field mt-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
                <label>Silence alarm (min)<input type="number" value={zone.signalLossMin} onChange={(e) => num("signalLossMin", e.target.value)} className="dark-field mt-1" /></label>
                <label>Stop alarm (min)<input type="number" value={zone.longStopMin} onChange={(e) => num("longStopMin", e.target.value)} className="dark-field mt-1" /></label>
                <label>Active hours (WAT)<span className="mt-1 flex gap-1"><input type="number" placeholder="from" value={zone.activeFromHour ?? ""} onChange={(e) => num("activeFromHour", e.target.value)} className="dark-field" /><input type="number" placeholder="to" value={zone.activeToHour ?? ""} onChange={(e) => num("activeToHour", e.target.value)} className="dark-field" /></span></label>
              </div>
              <textarea value={zone.notes ?? ""} onChange={(e) => setZone({ ...zone, notes: e.target.value })} placeholder="Why this stretch is risky, sources" rows={2} className="dark-field" />
              {err && <p className="text-xs text-alert">{err}</p>}
              <div className="flex gap-2"><button disabled={pending} onClick={saveZone} className="btn btn-safe flex-1">Save zone</button><button onClick={() => { setZoneEdit(null); setErr(null); api.current?.clear(); }} className="btn btn-ghost">Cancel</button></div>
            </div>
          ) : null}
          <ul className="mt-3 space-y-2">
            {corridors.map((c) => (
              <li key={c.id} className={`rounded-lg p-3 ring-1 ring-line ${c.active ? "bg-night" : "bg-night/40 opacity-60"}`}>
                <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${c.severity === "high" ? "bg-alert" : c.severity === "medium" ? "bg-amber" : "bg-mute"}`} /><b className="text-sm">{c.name}</b><span className="ml-auto text-[11px] text-snow/45">v{c.version}</span></div>
                <p className="mt-1 text-xs text-snow/60">Silence {c.signalLossMin} min · stop {c.longStopMin} min · {c.activeFromHour != null ? `${c.activeFromHour}:00–${c.activeToHour}:00` : "all day"}</p>
                <div className="mt-2 flex gap-3 text-xs">
                  <button onClick={() => setFit(c.polygon)} className="underline">Show</button>
                  {canZones && <button onClick={() => editZone(c)} className="underline">Edit</button>}
                  {canZones && <button onClick={() => start(() => toggleCorridor(c.id, !c.active))} className="ml-auto underline">{c.active ? "Disable" : "Enable"}</button>}
                </div>
              </li>
            ))}
          </ul>
        </>)}
      </aside>
      <section className="relative flex-1">
        <MapView config={config} fitTo={fit} onReady={setMap}
          data={{
            corridors: corridors.filter((c) => c.active && c.id !== zoneEdit),
            routes: routes.map((r) => ({ id: r.id, path: r.path })),
            shapes: { type: "FeatureCollection", features: live.filter((a) => a.id !== advEdit).flatMap((a) => ((a.shapes as GeoJSON.FeatureCollection)?.features ?? []).map((f) => ({ ...f, properties: { ...f.properties, color: KIND_COLOR[a.kind] } }))) },
          }} />
        <MapToolkit map={map} apiRef={api} storageKey="sc-tk-corridors" />
      </section>
    </div>
  );
}
