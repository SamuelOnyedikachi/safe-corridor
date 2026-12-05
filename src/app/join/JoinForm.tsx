"use client";
import { useActionState } from "react";
import { joinTrip } from "./actions";

export function JoinForm({ qrToken, plate }: { qrToken?: string; plate?: string }) {
  const [state, action, pending] = useActionState(joinTrip, {} as { error?: string; ok?: string; url?: string });
  if (state.ok && state.url) {
    return (
      <div className="card p-6 text-center" data-testid="join-ok">
        <h2 className="text-lg font-semibold">{state.ok}</h2>
        <p className="mt-2 break-all text-sm text-snow/70">{state.url}</p>
        <a className="btn btn-primary mt-4" href={state.url}>Open family safety link</a>
      </div>
    );
  }
  return (
    <form action={action} className="card space-y-3 p-5">
      {qrToken ? <input type="hidden" name="qr" value={qrToken} /> : (
        <>
          <label className="label">Vehicle plate<input name="plate" required defaultValue={plate ?? ""} className="field" placeholder="ABC 123 XY" /></label>
          <label className="label">Driver PIN (4 digits)<input name="pin" required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} className="field" /></label>
        </>
      )}
      <label className="label">Your full name<input name="name" required minLength={2} className="field" /></label>
      <label className="label">Your phone<input name="phone" required inputMode="tel" className="field" placeholder="0803 000 0000" /></label>
      <label className="label">Next of kin<input name="nokName" required className="field" /></label>
      <label className="label">Next of kin phone<input name="nokPhone" required inputMode="tel" className="field" /></label>
      {state.error && <p role="alert" className="text-sm text-alert">{state.error}</p>}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>{pending ? "Joining…" : "Join this trip"}</button>
      <p className="text-center text-xs text-snow/50">You can then share a live safety link with your family.</p>
    </form>
  );
}
