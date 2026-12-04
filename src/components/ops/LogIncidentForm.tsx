"use client";
import { useActionState } from "react";
import { reportIncident } from "@/app/incidents/actions";
import { TriageSuggest } from "@/components/ai/TriageSuggest";
import { MANUAL_TRIGGERS, REPORTED_BY, TRIGGER_LABEL, REPORTED_BY_LABEL } from "@/lib/incidentMeta";

export function LogIncidentForm({ tripId, compact = false, ai = false }: { tripId: string; compact?: boolean; ai?: boolean }) {
  const [state, action, pending] = useActionState(reportIncident, {});
  const field = compact ? "dark-field" : "field";
  return (
    <form action={action} className={compact ? "grid gap-2" : "grid gap-3 sm:grid-cols-2"}>
      <input type="hidden" name="tripId" value={tripId} />
      <label className="block text-xs opacity-70"><span className="mb-1 block">Type</span>
        <select name="trigger" required className={field} defaultValue="breakdown">
          {MANUAL_TRIGGERS.map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}
        </select>
      </label>
      <label className="block text-xs opacity-70"><span className="mb-1 block">Reported by</span>
        <select name="reportedBy" required className={field} defaultValue="park_agent">
          {REPORTED_BY.map((t) => <option key={t} value={t}>{REPORTED_BY_LABEL[t]}</option>)}
        </select>
      </label>
      <label className="block text-xs opacity-70"><span className="mb-1 block">Reporter phone (optional)</span>
        <input name="reporterPhone" className={field} placeholder="0803…" />
      </label>
      <label className={`block text-xs opacity-70 ${compact ? "" : "sm:col-span-2"}`}><span className="mb-1 block">Description</span>
        <textarea name="description" rows={compact ? 2 : 3} className={field} placeholder="What happened?" />
      </label>
      {ai && <div className={compact ? "" : "sm:col-span-2"}><TriageSuggest dark={compact} /></div>}
      <div className={compact ? "" : "sm:col-span-2"}>
        <button className={compact ? "btn btn-alert btn-sm" : "btn btn-alert"} disabled={pending}>{pending ? "Logging…" : "Log incident"}</button>
        {state.error && <p className="mt-2 text-sm text-alert">{state.error}</p>}
        {state.ok && <p className="mt-2 text-sm text-safe">{state.ok}</p>}
      </div>
    </form>
  );
}
