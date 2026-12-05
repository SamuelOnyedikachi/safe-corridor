"use client";
import { useActionState, useState, useTransition } from "react";
import { doCashClose, doJoinCodes, doTripNote } from "../desk-actions";

export function CashDeskForm({ tripId, expectedNaira }: { tripId: string; expectedNaira: number }) {
  const [state, action, pending] = useActionState(doCashClose.bind(null, tripId), {} as { error?: string; ok?: string });
  return (
    <form action={action} className="space-y-3">
      <p className="text-sm text-snow/70">Expected cash from the sealed manifest (cash fares and unpaid balances): <b className="tabular">N{expectedNaira.toLocaleString("en-NG")}</b></p>
      <label className="label">Cash counted (naira)<input name="naira" required inputMode="decimal" className="field" defaultValue={String(expectedNaira)} /></label>
      <label className="label">Notes (optional)<input name="notes" className="field" /></label>
      {state.error && <p className="text-sm text-alert">{state.error}</p>}
      {state.ok && <p className="text-sm text-mint">{state.ok}</p>}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Closing…" : "Close cash desk"}</button>
    </form>
  );
}

export function TripNoteForm({ tripId }: { tripId: string }) {
  const [state, action, pending] = useActionState(doTripNote.bind(null, tripId), {} as { error?: string; ok?: string });
  return (
    <form action={action} className="space-y-3">
      <label className="label">Type
        <select name="kind" className="field"><option value="note">Note</option><option value="delay">Delay</option><option value="checkpoint">Checkpoint</option></select>
      </label>
      <label className="label">Update for family<input name="body" required minLength={2} className="field" placeholder="Left the park, light traffic after Lokoja…" /></label>
      {state.error && <p className="text-sm text-alert">{state.error}</p>}
      {state.ok && <p className="text-sm text-mint">{state.ok}</p>}
      <button className="btn btn-soft" disabled={pending}>{pending ? "Posting…" : "Post update"}</button>
    </form>
  );
}

export function JoinCodes({ tripId }: { tripId: string }) {
  const [info, setInfo] = useState<{ pin?: string; qrUrl?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (rotate: boolean) => start(async () => {
    const r = await doJoinCodes(tripId, rotate);
    setInfo("error" in r ? { error: r.error } : { pin: r.pin, qrUrl: r.qrUrl });
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-snow/70">Walk-on passengers scan the vehicle QR or enter the plate and this PIN.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(false)}>Show join codes</button>
        <button type="button" className="btn btn-soft" disabled={pending} onClick={() => run(true)}>New PIN</button>
      </div>
      {info?.error && <p className="text-sm text-alert">{info.error}</p>}
      {info?.pin && <p className="text-2xl font-semibold tabular tracking-[.3em]">{info.pin}</p>}
      {info?.qrUrl && <p className="break-all text-xs text-snow/60">{info.qrUrl}</p>}
    </div>
  );
}
