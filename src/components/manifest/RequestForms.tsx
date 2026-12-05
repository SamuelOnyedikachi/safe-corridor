"use client";
import { useActionState, useTransition } from "react";
import { submitManifestRequest, reviewManifestRequest } from "@/app/trips/manifest-actions";

export function ManifestRequestForm({ tripId }: { tripId: string }) {
  const [state, action, pending] = useActionState(submitManifestRequest.bind(null, tripId), {} as { error?: string; ok?: string });
  return (
    <form action={action} className="mt-4 space-y-3">
      <label className="label">Why do you need this manifest?
        <textarea name="reason" required minLength={4} rows={3} className="field mt-1" placeholder="e.g. Road safety inspection at the checkpoint" />
      </label>
      {state.error && <p className="text-sm text-alert">{state.error}</p>}
      {state.ok && <p className="text-sm text-mint">{state.ok}</p>}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Sending…" : "Request access"}</button>
    </form>
  );
}

export function RequestActions({ requests }: { requests: { id: string }[] }) {
  const [pending, start] = useTransition();
  if (!requests.length) return null;
  return (
    <div className="rounded-xl bg-amber/10 p-3 text-sm ring-1 ring-amber/25">
      <p className="font-semibold">{requests.length} pending request{requests.length === 1 ? "" : "s"}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {requests.map((r) => (
          <span key={r.id} className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => start(async () => { await reviewManifestRequest(r.id, true); })}>Approve</button>
            <button type="button" className="btn btn-soft btn-sm" disabled={pending} onClick={() => start(async () => { await reviewManifestRequest(r.id, false); })}>Decline</button>
          </span>
        ))}
      </div>
    </div>
  );
}
