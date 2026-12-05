"use client";
import { useActionState } from "react";
import { AiSnap } from "@/components/ai/AiSnap";
import { requestPaxOtp, verifyPaxOtp, logoutPax, submitTravel, type S } from "./actions";

export function PaxAuth({ next }: { next?: string } = {}) {
  const [sent, send, sending] = useActionState(requestPaxOtp, {} as S);
  const [v, verify, verifying] = useActionState(verifyPaxOtp, {} as S);
  return (
    <div className="space-y-4">
      <form action={send} className="grid gap-2">
        <label className="label">Phone<input name="phone" required className="field" placeholder="0803…" /></label>
        <button className="btn btn-soft" disabled={sending}>{sending ? "Sending…" : "Send code"}</button>
        {sent.error && <p className="text-sm text-alert">{sent.error}</p>}
        {sent.ok && <p className="text-sm text-safe">{sent.ok}{sent.devCode ? ` Dev code: ${sent.devCode}` : ""}</p>}
      </form>
      <form action={verify} className="grid gap-2">
        {next && <input type="hidden" name="next" value={next} />}
        <label className="label">Phone (same as above)<input name="phone" required className="field" placeholder="0803…" /></label>
        <label className="label">6-digit code<input name="code" required inputMode="numeric" className="field" maxLength={6} /></label>
        <button className="btn btn-primary" disabled={verifying}>{verifying ? "Checking…" : "Sign in"}</button>
        {v.error && <p className="text-sm text-alert">{v.error}</p>}
      </form>
    </div>
  );
}

export function PaxLogout({ full = false }: { full?: boolean }) {
  return <form action={() => logoutPax()}><button className={full ? "btn btn-soft w-full text-alert" : "btn btn-ghost btn-sm"}>Sign out</button></form>;
}

export function TravelForm({ parks, operators, ai }: { parks: { id: string; name: string; state: string | null }[]; operators: { id: string; name: string }[]; ai?: { ticket: boolean } }) {
  const [state, action, pending] = useActionState(submitTravel, {} as S);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      {ai?.ticket && <AiSnap kind="ticket" extra={{ target: "travel" }} className="sm:col-span-2" />}
      <input type="hidden" name="tripId" defaultValue="" />
      <input type="hidden" name="aiAssisted" defaultValue="" />
      <label className="label sm:col-span-2">Your name<input name="name" required className="field" /></label>
      <label className="label">Park<select name="parkId" className="field"><option value="">—</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}{p.state ? ` (${p.state})` : ""}</option>)}</select></label>
      <label className="label">Operator<select name="tenantId" className="field"><option value="">—</option>{operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <label className="label">Plate<input name="plate" className="field" placeholder="KJA-123-AB" /></label>
      <label className="label">Date of travel<input type="date" name="travelDate" required className="field" /></label>
      <label className="label">Seat<input name="seat" className="field" /></label>
      <label className="label">NIN (optional)<input name="nin" inputMode="numeric" className="field" maxLength={11} /></label>
      <label className="label">Next of kin name<input name="nokName" className="field" /></label>
      <label className="label">Next of kin phone<input name="nokPhone" className="field" /></label>
      <label className="label sm:col-span-2">Notes<input name="notes" className="field" /></label>
      <div className="sm:col-span-2">
        <button className="btn btn-safe" disabled={pending}>{pending ? "Saving…" : "Add travel"}</button>
        {state.error && <p className="mt-2 text-sm text-alert">{state.error}</p>}
        {state.ok && <p className="mt-2 text-sm text-safe">{state.ok}</p>}
      </div>
    </form>
  );
}
