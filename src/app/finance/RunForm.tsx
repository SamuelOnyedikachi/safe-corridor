"use client";
import { useActionState } from "react";
import { runSettlementAction } from "./actions";
export function RunForm({ day }: { day: string }) {
  const [s, action, pending] = useActionState(runSettlementAction, {} as { error?: string; ok?: string });
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="text-xs text-snow/60">Service day<input name="day" type="date" defaultValue={day} className="dark-field" /></label>
      <button disabled={pending} className="btn btn-mint">Run settlement</button>
      {s.error && <span className="text-sm text-alert">{s.error}</span>}{s.ok && <span className="text-sm text-safe">{s.ok}</span>}
    </form>
  );
}
