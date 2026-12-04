"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { Map as MlMap } from "maplibre-gl";
import MapView, { type LngLat } from "@/components/MapView";
import MapToolkit, { type ToolkitApi } from "@/components/map/MapToolkit";
import type { MapClientConfig } from "@/lib/map/config";
import { Pagination } from "@/components/ui/Pagination";
import { InfoTip } from "@/components/ui/Tooltip";
import { NavIcon } from "@/components/nav/Icon";
import { useClientPaging } from "@/lib/client/pageSize";
import { pageSlice } from "@/lib/paging";
import { circleRadius, destination, newId, type TFeature } from "@/lib/mapTools";
import { hhmm, windowLabel, ZONE_KIND_COLOR, ZONE_KIND_LABEL, ZONE_KINDS, type ZoneKind } from "@/lib/geofence/core";
import { saveGeofence, toggleGeofence, type GeofenceInput } from "./actions";

export type Zone = {
  id: string; name: string; kind: string; action: string; shape: string; ring: LngLat[]; centerLon: number; centerLat: number; radiusM: number | null; areaRef: string | null;
  alertEnter: boolean; alertExit: boolean; dwellMin: number | null; activeFromMin: number | null; activeToMin: number | null; severity: "low" | "medium" | "high";
  appliesTo: string; appliesTenantId: string | null; appliesRouteId: string | null; appliesLabel: string; tenantId: string | null; owner: string; notes: string | null; active: boolean;
  events7: number; insideNow: number; canEdit: boolean;
};
type Opt = { id: string; name: string };
const colorOf = (k: string) => ZONE_KIND_COLOR[k as ZoneKind] ?? "#A78BFA";
const kindLabel = (k: string) => ZONE_KIND_LABEL[k as ZoneKind] ?? "Zone";
const KIND_HELP: Record<ZoneKind, string> = {
  no_go: "Vehicles must never enter. Entering raises a geofence alarm and warns the driver.",
  restricted: "Allowed only with a reason (e.g. a checkpoint area at night). Alerts raise an alarm and warn the driver.",
  watch: "Just keep an eye on it. Events notify the control room; no alarm.",
  custom: "You choose: raise an alarm, or only notify the control room.",
};
const blank = { name: "", kind: "watch" as ZoneKind, action: "notify" as "alarm" | "notify", owner: "", severity: "medium" as Zone["severity"], source: "draw" as "draw" | "area", areaId: "",
  alertEnter: true, alertExit: false, dwellMin: "" as string, activeFrom: "", activeTo: "", appliesTo: "all", appliesTenantId: "", appliesRouteId: "", notes: "" };

export default function GeofenceEditor({ config, zones, areas, owners, routes, operators, initialEdit }: {
  config: MapClientConfig; zones: Zone[]; areas: { id: string; label: string }[]; owners: Opt[]; routes: (Opt & { tenantId: string })[]; operators: Opt[]; initialEdit: string | null;
}) {
  const [map, setMap] = useState<MlMap | null>(null);
  const api = useRef<ToolkitApi | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [f, setF] = useState({ ...blank, owner: owners[0]?.id ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [fit, setFit] = useState<LngLat[] | null>(null);
  const [q, setQ] = useState("");
  const [areaQ, setAreaQ] = useState("");
  const [showOff, setShowOff] = useState(false);
  const pg = useClientPaging(`${q}|${showOff}`);
  const started = useRef(false);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return zones.filter((z) => (showOff || z.active) && (!s || [z.name, z.owner, kindLabel(z.kind)].some((x) => x.toLowerCase().includes(s))));
  }, [zones, q, showOff]);
  const platformOwner = f.owner === "";
  const routeOpts = routes.filter((r) => platformOwner || r.tenantId === f.owner);
  const areaOpts = useMemo(() => { const s = areaQ.trim().toLowerCase(); return (s ? areas.filter((a) => a.label.toLowerCase().includes(s)) : areas).slice(0, 200); }, [areas, areaQ]);

  const editZone = (z: Zone) => {
    setEdit(z.id); setErr(null); setOk(null);
    setF({ name: z.name, kind: (ZONE_KINDS as readonly string[]).includes(z.kind) ? (z.kind as ZoneKind) : "custom", action: z.action === "alarm" ? "alarm" : "notify", owner: z.tenantId ?? "", severity: z.severity,
      source: z.shape === "area" ? "area" : "draw", areaId: z.areaRef ?? "", alertEnter: z.alertEnter, alertExit: z.alertExit, dwellMin: z.dwellMin ? String(z.dwellMin) : "",
      activeFrom: z.activeFromMin != null ? hhmm(z.activeFromMin) : "", activeTo: z.activeToMin != null ? hhmm(z.activeToMin) : "", appliesTo: z.appliesTo, appliesTenantId: z.appliesTenantId ?? "", appliesRouteId: z.appliesRouteId ?? "", notes: z.notes ?? "" });
    const color = colorOf(z.kind);
    const feat: TFeature = z.shape === "circle" && z.radiusM
      ? { id: newId(), kind: "circle", coords: [[z.centerLon, z.centerLat], destination([z.centerLon, z.centerLat], z.radiusM, 90)], color, text: z.name }
      : { id: newId(), kind: "polygon", coords: z.ring, color, text: z.name };
    if (z.shape !== "area") { api.current?.load([feat]); api.current?.select(feat.id); } else api.current?.clear();
    setFit(z.ring);
  };
  useEffect(() => {
    if (started.current || !initialEdit || !map) return;
    started.current = true;
    const z = zones.find((x) => x.id === initialEdit);
    const t = setTimeout(() => { if (z?.canEdit) editZone(z); else if (initialEdit === "new") newZone(); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, initialEdit]);
  function newZone() { setEdit("new"); setF({ ...blank, owner: owners[0]?.id ?? "" }); api.current?.clear(); setOk(null); setErr(null); }

  const drawnGeometry = (): GeofenceInput["geometry"] | null => {
    const a = api.current; if (!a) return null;
    const pick = (x: TFeature | null | undefined) => (x && (x.kind === "polygon" || x.kind === "circle") ? x : null);
    const shapes = a.features.filter((x) => x.kind === "polygon" || x.kind === "circle");
    const s = pick(a.selected) ?? (shapes.length === 1 ? shapes[0] : null);
    if (!s) return null;
    if (s.kind === "circle") return { shape: "circle", center: s.coords[0]!, radiusM: circleRadius(s) };
    return { shape: "polygon", ring: s.coords };
  };
  const save = () => start(async () => {
    setErr(null); setOk(null);
    const geometry = f.source === "area" ? (f.areaId ? { shape: "area" as const, areaId: f.areaId } : null) : drawnGeometry();
    if (!geometry) { setErr(f.source === "area" ? "Pick a state or senatorial district." : "Draw one area or circle on the map (or select it), then save."); return; }
    const r = await saveGeofence({
      id: edit && edit !== "new" ? edit : undefined, name: f.name, kind: f.kind, action: f.action, tenantId: f.owner || null, geometry,
      alertEnter: f.alertEnter, alertExit: f.alertExit, dwellMin: f.dwellMin ? Math.round(Number(f.dwellMin)) : null, activeFrom: f.activeFrom || undefined, activeTo: f.activeTo || undefined,
      severity: f.severity, appliesTo: f.appliesTo as GeofenceInput["appliesTo"], appliesTenantId: f.appliesTenantId || null, appliesRouteId: f.appliesRouteId || null, notes: f.notes || undefined,
    });
    if (r.error) setErr(r.error); else { setEdit(null); api.current?.clear(); setOk("Zone saved. It applies to new fixes within a few seconds."); }
  });

  const features: GeoJSON.Feature[] = zones.filter((z) => z.active && z.id !== edit).map((z) => ({
    type: "Feature", geometry: { type: "Polygon", coordinates: [[...z.ring, z.ring[0]]] },
    properties: { id: z.id, zone: 1, title: z.name, kind: kindLabel(z.kind), severity: z.severity, area: `${z.owner} · ${windowLabel(z)}`, color: colorOf(z.kind) },
  }));

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[390px] shrink-0 overflow-y-auto border-r border-line bg-panel p-4 text-snow" data-testid="geofence-aside">
        <div className="mb-3 flex items-center justify-between">
          <h1 data-testid="page-heading" className="flex items-center gap-2 font-semibold"><NavIcon name="Hexagon" size="sm" />Geofences<InfoTip text="Zones you draw. Vehicles on live trips are checked on every GPS fix: entering, leaving or staying too long raises an alarm or notifies the control room." doc="geofences" /></h1>
          {!edit && owners.length > 0 && <button onClick={newZone} className="btn btn-safe !py-1.5 text-xs" data-testid="new-zone">New zone</button>}
        </div>
        {ok && <p className="mb-3 rounded-lg bg-mint/10 px-3 py-2 text-xs text-mint ring-1 ring-mint/30">{ok}</p>}
        {edit ? (
          <div className="space-y-3 rounded-xl bg-night p-3 text-xs ring-1 ring-line" data-testid="zone-form">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Zone name, e.g. Jere forest stretch" className="dark-field text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <label>Type<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ZoneKind })} className="dark-field mt-1">{ZONE_KINDS.map((k) => <option key={k} value={k}>{ZONE_KIND_LABEL[k]}</option>)}</select></label>
              <label>Severity<select value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as Zone["severity"] })} className="dark-field mt-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            </div>
            <p className="text-[11px] text-snow/50">{KIND_HELP[f.kind]}</p>
            {f.kind === "custom" && <label className="block">When it fires<select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value as "alarm" | "notify" })} className="dark-field mt-1"><option value="notify">Notify the control room</option><option value="alarm">Raise a geofence alarm</option></select></label>}
            <label className="block">Owner<select value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value, appliesRouteId: "" })} className="dark-field mt-1">{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <div>
              <p className="mb-1">Shape</p>
              <div className="flex gap-1 rounded-lg bg-panel p-1 ring-1 ring-line">
                {(["draw", "area"] as const).map((s) => <button key={s} onClick={() => setF({ ...f, source: s })} className={`flex-1 rounded-md py-1 ${f.source === s ? "bg-fg/10 text-snow" : "text-snow/55"}`}>{s === "draw" ? "Draw on map" : "State or district"}</button>)}
              </div>
              {f.source === "draw" ? <p className="mt-1.5 text-[11px] text-snow/50">Draw an area or circle with the map tools. With several, select one.</p> : (
                <div className="mt-1.5 space-y-1.5">
                  <input value={areaQ} onChange={(e) => setAreaQ(e.target.value)} placeholder="Filter, e.g. Kaduna" className="dark-field" />
                  <select value={f.areaId} onChange={(e) => setF({ ...f, areaId: e.target.value })} size={6} className="dark-field" data-testid="area-pick">{areaOpts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
                </div>
              )}
            </div>
            <div>
              <p className="mb-1">Alert when a vehicle…</p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.alertEnter} onChange={(e) => setF({ ...f, alertEnter: e.target.checked })} />enters</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.alertExit} onChange={(e) => setF({ ...f, alertExit: e.target.checked })} />leaves</label>
                <label className="flex items-center gap-1.5">stays over<input type="number" min={1} max={1440} value={f.dwellMin} onChange={(e) => setF({ ...f, dwellMin: e.target.value })} placeholder="—" className="dark-field !w-16 !py-1" />min</label>
              </div>
            </div>
            <label className="block">Active hours (WAT, optional)<span className="mt-1 flex items-center gap-1.5"><input type="time" value={f.activeFrom} onChange={(e) => setF({ ...f, activeFrom: e.target.value })} className="dark-field" />to<input type="time" value={f.activeTo} onChange={(e) => setF({ ...f, activeTo: e.target.value })} className="dark-field" /></span><span className="mt-1 block text-[11px] text-snow/45">e.g. 22:00 to 05:00. Outside them, events are only logged.</span></label>
            <div className="grid grid-cols-2 gap-2">
              <label>Applies to<select value={f.appliesTo} onChange={(e) => setF({ ...f, appliesTo: e.target.value })} className="dark-field mt-1"><option value="all">{platformOwner ? "All vehicles" : "All our vehicles"}</option>{platformOwner && <option value="operator">One operator</option>}<option value="route">One route</option></select></label>
              {f.appliesTo === "operator" && platformOwner && <label>Operator<select value={f.appliesTenantId} onChange={(e) => setF({ ...f, appliesTenantId: e.target.value })} className="dark-field mt-1"><option value="">Pick…</option>{operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
              {f.appliesTo === "route" && <label>Route<select value={f.appliesRouteId} onChange={(e) => setF({ ...f, appliesRouteId: e.target.value })} className="dark-field mt-1"><option value="">Pick…</option>{routeOpts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
            </div>
            <textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Why this zone, and what the control room should do" rows={2} className="dark-field" />
            {err && <p className="text-alert">{err}</p>}
            <div className="flex gap-2"><button disabled={pending} onClick={save} className="btn btn-safe flex-1" data-testid="save-zone">{edit === "new" ? "Create zone" : "Save changes"}</button><button onClick={() => { setEdit(null); setErr(null); api.current?.clear(); }} className="btn btn-ghost">Cancel</button></div>
          </div>
        ) : null}
        <div className="mt-3 flex items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search zones" className="dark-field flex-1" />
          <span className="pill bg-fg/5 text-snow/60 tabular">{shown.length}</span>
        </div>
        <ul className="mt-3 space-y-2" data-testid="zone-list">
          {shown.length === 0 && <li className="text-[13px] text-snow/50">No zones yet. Draw one with “New zone”.</li>}
          {pageSlice(shown, { page: pg.page, size: pg.size, offset: 0 }).map((z) => (
            <li key={z.id} className={`rounded-lg p-3 ring-1 ring-line ${z.active ? "bg-night" : "bg-night/40 opacity-60"}`}>
              <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(z.kind) }} /><Link href={`/admin/geofences/${z.id}`} className="text-sm font-semibold hover:text-mint hover:underline">{z.name}</Link><span className="ml-auto text-[11px] text-snow/45">{kindLabel(z.kind)}</span></div>
              <p className="mt-1 text-xs text-snow/60">{z.owner} · {z.appliesLabel} · {windowLabel(z)}</p>
              <p className="text-[11px] text-snow/45">{[z.alertEnter && "enter", z.alertExit && "exit", z.dwellMin && `dwell > ${z.dwellMin} min`].filter(Boolean).join(", ") || "log only"} · {z.action === "alarm" ? "alarm" : "notify"} · {z.severity}</p>
              <div className="mt-2 flex items-center gap-3 text-xs">
                <Link href={`/admin/geofences/${z.id}`} data-drill="" className="tabular text-mint hover:underline">{z.events7} event{z.events7 === 1 ? "" : "s"} · 7 days</Link>
                {z.insideNow > 0 && <span className="pill bg-amber/15 text-amber tabular">{z.insideNow} inside now</span>}
                <button onClick={() => setFit(z.ring)} className="ml-auto underline">Show</button>
                {z.canEdit && <button onClick={() => editZone(z)} className="underline">Edit</button>}
                {z.canEdit && <button onClick={() => start(async () => { const r = await toggleGeofence(z.id, !z.active); if (r.error) setErr(r.error); })} className="underline">{z.active ? "Disable" : "Enable"}</button>}
              </div>
            </li>
          ))}
        </ul>
        <Pagination total={shown.length} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} className="mt-3" />
        {zones.some((z) => !z.active) && <button onClick={() => setShowOff((s) => !s)} className="mt-2 text-xs text-snow/50 underline">{showOff ? "Hide" : "Show"} disabled zones</button>}
      </aside>
      <section className="relative flex-1">
        <MapView config={config} fitTo={fit} onReady={setMap} data={{ shapes: { type: "FeatureCollection", features } }} />
        <MapToolkit map={map} apiRef={api} storageKey="sc-tk-geofences" />
      </section>
    </div>
  );
}
