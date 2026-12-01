"use client";
import { useState, useTransition } from "react";
import { ackIncident, confirmIncident, falseAlarmIncident, handoffIncident, closeIncidentAction, noteIncident } from "../actions";

export function IncidentActions({ id, status, canOperate, agencies, handedTo }: { id: string; status: string; canOperate: boolean; agencies: { id: string; name: string }[]; handedTo: string | null }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [agency, setAgency] = useState(agencies[0]?.id ?? "");
  const run = (f: () => Promise<void>) => start(async () => { setErr(null); try { await f(); setText(""); } catch (e) { setErr((e as Error).message); } });
  const active = ["open", "acknowledged", "confirmed"].includes(status);
  return (
    <div className="space-y-3">
      {active && (
        <div className="flex flex-wrap gap-2">
          {status === "open" && <button disabled={pending} onClick={() => run(() => ackIncident(id))} className="btn btn-alert">Acknowledge</button>}
          {canOperate && status !== "confirmed" && <button disabled={pending} onClick={() => run(() => confirmIncident(id, text || undefined))} className="btn btn-amber" title="Confirms a real emergency: legal hold, next-of-kin messages">Confirm emergency</button>}
          {canOperate && status !== "confirmed" && <button disabled={pending || text.trim().length < 4} onClick={() => run(() => falseAlarmIncident(id, text))} className="btn btn-ghost" title="Write the reason in the box first">False alarm</button>}
          <button disabled={pending || text.trim().length < 4} onClick={() => run(() => closeIncidentAction(id, text))} className="btn btn-ghost" title="Write the outcome in the box first">Close</button>
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Note, reason for false alarm, or outcome when closing. Call log: who you spoke to and what they said." className="dark-field" />
      <div className="flex flex-wrap gap-2">
        <button disabled={pending || !text.trim()} onClick={() => run(() => noteIncident(id, text))} className="btn btn-ghost">Add note</button>
        {canOperate && active && agencies.length > 0 && (
          <span className="flex gap-2">
            <select value={agency} onChange={(e) => setAgency(e.target.value)} className="dark-field !w-auto">{agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <button disabled={pending || !agency} onClick={() => run(() => handoffIncident(id, agency, text || undefined))} className="btn btn-ghost">{handedTo ? "Hand to another agency" : "Hand to agency"}</button>
          </span>
        )}
      </div>
      {err && <p className="text-sm text-alert">{err}</p>}
    </div>
  );
}
