"use client";
import { useState, useTransition } from "react";
import { ambulanceCancelAction, ambulanceDispatchAction } from "../actions";

type Provider = { id: string; name: string; type: string; distanceKm: number; available: boolean; busy: boolean; phone: string | null; is24h: boolean };
type Hospital = { id: string; name: string; distanceKm: number; phone: string | null; verified: boolean; kind: string };
type Job = { id: string; unit: string; status: string; label: string; at: string; hospital: string | null; lastFix: string | null; open: boolean };

/** Control room: nearest verified ambulances (send a request), the hospitals to take patients to, and the requests sent so far. */
export function AmbulancePanel({ id, active, providers, hospitals, jobs }: { id: string; active: boolean; providers: Provider[]; hospitals: Hospital[]; jobs: Job[] }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [hosp, setHosp] = useState(hospitals[0]?.id ?? "");
  const [note, setNote] = useState("");
  const run = (f: () => Promise<string | null>) => start(async () => { setErr(null); try { const e = await f(); if (e) setErr(e); } catch (e) { setErr((e as Error).message); } });
  const asked = new Set(jobs.filter((j) => j.open).map((j) => j.unit));
  return (
    <div data-testid="ambulance-panel">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-snow/60">Ambulances</h2>
      {jobs.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {jobs.map((j) => (
            <li key={j.id} className="flex items-center gap-2 rounded-lg bg-night px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><b>{j.unit}</b> · {j.label}{j.hospital ? ` · to ${j.hospital}` : ""}<span className="block text-xs text-snow/45">{j.at}{j.lastFix ? ` · live position ${j.lastFix}` : ""}</span></span>
              {j.open && active && <button disabled={pending} className="btn btn-ghost btn-sm" onClick={() => run(() => ambulanceCancelAction(id, j.id, "Cancelled by the control room"))}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}
      {!active ? null : providers.length === 0 ? <p className="text-sm text-snow/50">No verified ambulance covers this point. Call 112.</p> : (
        <>
          <div className="mb-2 grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-snow/60">Take patients to<select value={hosp} onChange={(e) => setHosp(e.target.value)} className="dark-field mt-1"><option value="">Crew decides</option>{hospitals.map((h) => <option key={h.id} value={h.id}>{h.name} · {h.distanceKm.toFixed(1)} km{h.verified ? " ✓" : ""}</option>)}</select></label>
            <label className="text-xs text-snow/60">Note for the crew<input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="e.g. 2 injured, one trapped" className="dark-field mt-1" /></label>
          </div>
          <ul className="space-y-1.5">
            {providers.map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-lg bg-night px-3 py-2 text-sm">
                <span className="min-w-0 flex-1"><span className="block truncate">{p.name} <span className="text-xs text-snow/45">· {p.type === "government" ? "Government" : "Private"}{p.is24h ? " · 24 h" : ""}</span></span>
                  <span className="text-xs text-snow/45">{p.distanceKm.toFixed(0)} km from base{!p.available ? " · not available" : p.busy ? " · all units busy" : ""}</span></span>
                {p.phone && <a href={`tel:${p.phone}`} className="btn btn-ghost btn-sm">Call</a>}
                {asked.has(p.name) ? <span className="pill bg-safe/15 text-safe">Asked</span>
                  : <button disabled={pending} className="btn btn-alert btn-sm" onClick={() => run(() => ambulanceDispatchAction(id, p.id, hosp, note))} data-testid="ambulance-dispatch">Send</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-[#FF8A8E]">{err}</p>}
    </div>
  );
}
