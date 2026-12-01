"use client";
import { useState, useTransition } from "react";
import MapView, { type LngLat } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";
import { saveCorridor, toggleCorridor } from "./actions";

type Cor = { id: string; name: string; severity: "low" | "medium" | "high"; polygon: LngLat[]; signalLossMin: number; longStopMin: number; activeFromHour: number | null; activeToHour: number | null; active: boolean; version: number; notes: string | null };
const blank = { name: "", severity: "high" as "low" | "medium" | "high", signalLossMin: 10, longStopMin: 10, activeFromHour: null as number | null, activeToHour: null as number | null, notes: "" };

export default function CorridorEditor({ config, corridors, routes }: { config: MapClientConfig; corridors: Cor[]; routes: { id: string; path: LngLat[] }[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ ...blank });
  const [draft, setDraft] = useState<LngLat[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [fit, setFit] = useState<LngLat[] | null>(null);

  const edit = (c: Cor) => { setEditing(c.id); setForm({ name: c.name, severity: c.severity, signalLossMin: c.signalLossMin, longStopMin: c.longStopMin, activeFromHour: c.activeFromHour, activeToHour: c.activeToHour, notes: c.notes ?? "" }); setDraft(c.polygon); setFit(c.polygon); setDrawing(false); };
  const fresh = () => { setEditing("new"); setForm({ ...blank }); setDraft([]); setDrawing(true); };
  const save = () => start(async () => {
    setErr(null);
    const r = await saveCorridor({ id: editing && editing !== "new" ? editing : undefined, ...form, polygon: draft, notes: form.notes || undefined });
    if (r.error) setErr(r.error); else { setEditing(null); setDraft([]); setDrawing(false); }
  });
  const num = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v === "" ? null : Number(v) }));

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[380px] shrink-0 overflow-y-auto border-r border-line bg-panel p-4 text-snow">
        <div className="mb-3 flex items-center justify-between"><h1 className="font-semibold">Risk corridors</h1><button onClick={fresh} className="btn btn-safe !py-1.5 text-xs">New corridor</button></div>
        {editing ? (
          <div className="space-y-3 rounded-xl bg-night p-3 ring-1 ring-line">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name, e.g. Okene–Lokoja stretch" className="dark-field" />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label>Severity<select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value as "high" })} className="dark-field mt-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
              <label>Silence alarm (min)<input type="number" value={form.signalLossMin} onChange={(e) => num("signalLossMin", e.target.value)} className="dark-field mt-1" /></label>
              <label>Stop alarm (min)<input type="number" value={form.longStopMin} onChange={(e) => num("longStopMin", e.target.value)} className="dark-field mt-1" /></label>
              <label>Active hours (WAT)<span className="mt-1 flex gap-1"><input type="number" placeholder="from" value={form.activeFromHour ?? ""} onChange={(e) => num("activeFromHour", e.target.value)} className="dark-field" /><input type="number" placeholder="to" value={form.activeToHour ?? ""} onChange={(e) => num("activeToHour", e.target.value)} className="dark-field" /></span></label>
            </div>
            <textarea value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Why this stretch is risky, sources" rows={2} className="dark-field" />
            <p className="text-xs text-snow/60">{drawing ? "Click the map to add corner points." : "Shape locked."} {draft.length} points.</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setDrawing((d) => !d)} className="btn btn-ghost !py-1 text-xs">{drawing ? "Stop drawing" : "Edit shape"}</button>
              <button onClick={() => setDraft((d) => d.slice(0, -1))} className="btn btn-ghost !py-1 text-xs">Undo point</button>
              <button onClick={() => setDraft([])} className="btn btn-ghost !py-1 text-xs">Clear</button>
            </div>
            {err && <p className="text-xs text-alert">{err}</p>}
            <div className="flex gap-2"><button disabled={pending} onClick={save} className="btn btn-safe flex-1">Save</button><button onClick={() => { setEditing(null); setDraft([]); setDrawing(false); }} className="btn btn-ghost">Cancel</button></div>
          </div>
        ) : null}
        <ul className="mt-3 space-y-2">
          {corridors.map((c) => (
            <li key={c.id} className={`rounded-lg p-3 ring-1 ring-line ${c.active ? "bg-night" : "bg-night/40 opacity-60"}`}>
              <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${c.severity === "high" ? "bg-alert" : c.severity === "medium" ? "bg-amber" : "bg-mute"}`} /><b className="text-sm">{c.name}</b><span className="ml-auto text-xs text-snow/40">v{c.version}</span></div>
              <p className="mt-1 text-xs text-snow/60">Silence {c.signalLossMin} min · stop {c.longStopMin} min · {c.activeFromHour != null ? `${c.activeFromHour}:00–${c.activeToHour}:00` : "all day"}</p>
              <div className="mt-2 flex gap-2 text-xs">
                <button onClick={() => edit(c)} className="underline">Edit</button>
                <button onClick={() => setFit(c.polygon)} className="underline">Show</button>
                <button onClick={() => start(() => toggleCorridor(c.id, !c.active))} className="ml-auto underline">{c.active ? "Disable" : "Enable"}</button>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <section className="relative flex-1">
        <MapView config={config} variant="dark" fitTo={fit}
          data={{ corridors: corridors.filter((c) => c.active && c.id !== editing), routes: routes.map((r) => ({ id: r.id, path: r.path })), draft }}
          onMapClick={(p) => { if (drawing) setDraft((d) => [...d, [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))]]); }} />
      </section>
    </div>
  );
}
