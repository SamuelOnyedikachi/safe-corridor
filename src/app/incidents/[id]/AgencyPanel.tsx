"use client";
import { useState, useTransition } from "react";
import { agencyAckAction, dispatchAction, dispatchStatusAction, commsAction } from "../actions";

export type GrantRow = { agency: string; kind: string | null; source: string; ackAt: string | null };
export type DispatchRow = { id: string; agency: string; unit: string; status: string; etaMin: number | null; at: string };
export type CommsRow = { id: number; from: string; who: string; note: string; at: string };

const hhmm = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

/** Agency transmission: which agencies have it (auto feed or handoff), their acknowledgement, dispatched units and the comms thread. */
export function AgencyPanel({ id, active, isAgency, myAck, grants, dispatches, comms }: { id: string; active: boolean; isAgency: boolean; myAck: boolean; grants: GrantRow[]; dispatches: DispatchRow[]; comms: CommsRow[] }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [unit, setUnit] = useState(""); const [eta, setEta] = useState(""); const [msg, setMsg] = useState("");
  const run = (f: () => Promise<void>, after?: () => void) => start(async () => { setErr(null); try { await f(); after?.(); } catch (e) { setErr((e as Error).message); } });
  return (
    <div className="space-y-3" data-testid="agency-panel">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-snow/60">Agencies</h2>
      {grants.length === 0 ? <p className="text-sm text-snow/50">Not shared with any agency yet.</p> : (
        <ul className="space-y-1 text-sm">{grants.map((g) => <li key={g.agency} className="flex items-center justify-between rounded-lg bg-night px-3 py-2"><span>{g.agency} <span className="text-xs text-snow/45">{g.source === "auto" ? "automatic feed" : "handoff"}</span></span><span className={`pill ${g.ackAt ? "bg-safe/20 text-safe" : "bg-amber/20 text-amber"}`}>{g.ackAt ? `acknowledged ${hhmm(g.ackAt)}` : "awaiting acknowledgement"}</span></li>)}</ul>
      )}
      {isAgency && active && !myAck && <button disabled={pending} onClick={() => run(() => agencyAckAction(id))} className="btn btn-alert w-full">Acknowledge for my agency</button>}
      {isAgency && active && (
        <div className="grid grid-cols-[1fr_80px_auto] gap-2">
          <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Unit (e.g. Patrol 3, Lokoja)" className="dark-field" />
          <input value={eta} onChange={(e) => setEta(e.target.value.replace(/\D/g, ""))} placeholder="ETA min" className="dark-field" />
          <button disabled={pending || unit.trim().length < 2} onClick={() => run(() => dispatchAction(id, unit, eta, ""), () => { setUnit(""); setEta(""); })} className="btn btn-mint">Dispatch</button>
        </div>
      )}
      {dispatches.length > 0 && (
        <ul className="space-y-1 text-sm">{dispatches.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-night px-3 py-2">
            <span className="font-medium">{d.unit}</span><span className="text-xs text-snow/45">{d.agency} · {hhmm(d.at)}{d.etaMin ? ` · ETA ${d.etaMin} min` : ""}</span>
            <span className="ml-auto pill bg-slate2 capitalize">{d.status.replace("_", " ")}</span>
            {isAgency && d.status !== "cleared" && <button disabled={pending} onClick={() => run(() => dispatchStatusAction(id, d.id, d.status === "dispatched" ? "on_scene" : "cleared"))} className="btn btn-ghost btn-sm">{d.status === "dispatched" ? "On scene" : "Cleared"}</button>}
          </li>
        ))}</ul>
      )}
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-snow/50">Comms thread</p>
        <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm" data-testid="comms">
          {comms.length === 0 && <li className="text-snow/45">No messages yet.</li>}
          {comms.map((c) => <li key={c.id} className="rounded-lg bg-night px-3 py-2"><span className="text-xs text-snow/45">{c.from} · {c.who} · {hhmm(c.at)}</span><div>{c.note}</div></li>)}
        </ul>
        {active && <div className="mt-2 flex gap-2"><input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message to everyone on this incident" className="dark-field flex-1" /><button disabled={pending || !msg.trim()} onClick={() => run(() => commsAction(id, msg), () => setMsg(""))} className="btn btn-ghost">Send</button></div>}
      </div>
      {err && <p className="text-sm text-alert">{err}</p>}
    </div>
  );
}

export function NearbyList({ rows }: { rows: { id: string; plate: string; code: string; operator: string; driver: string | null; reason: string; distanceM: number; status: string; ackedAt: string | null; smsAt: string | null; createdAt: string }[] }) {
  const now = Date.now();
  return (
    <div data-testid="nearby-vehicles">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-snow/60">Nearby vehicles warned ({rows.length})</h2>
      {rows.length === 0 ? <p className="text-sm text-snow/50">No other active vehicles in range.</p> : (
        <ul className="space-y-1.5">{rows.map((r) => {
          const late = !r.ackedAt && now - new Date(r.createdAt).getTime() > 60_000;
          return (
            <li key={r.id} className="flex items-center gap-3 rounded-lg bg-night px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="block font-medium">{r.plate} · {r.code}</span><span className="text-xs text-snow/45">{r.operator}{r.driver ? ` · ${r.driver}` : ""} · {(r.distanceM / 1000).toFixed(1)} km {r.reason === "ahead" ? "behind on the corridor, heading here" : "away"}</span></span>
              <span className={`pill shrink-0 ${r.ackedAt ? "bg-safe/20 text-safe" : r.status !== "sent" ? "bg-slate2 text-snow/70" : late ? "bg-amber/25 text-amber" : "bg-slate2"}`}>{r.ackedAt ? "acknowledged" : r.status === "suppressed" ? "rate-limited" : r.status === "no_driver" ? "no driver" : r.smsAt ? "SMS sent" : late ? "not acknowledged" : "alerted"}</span>
            </li>
          );
        })}</ul>
      )}
    </div>
  );
}
