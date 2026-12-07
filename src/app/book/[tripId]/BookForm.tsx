"use client";
import { useActionState, useState } from "react";
import { holdAndPay } from "../actions";
import { FrscNotice } from "@/components/frsc/FrscNotice";

export function BookForm({ tripId, seats, taken, holdMinutes }: { tripId: string; seats: number; taken: number[]; holdMinutes: number }) {
  const [state, action, pending] = useActionState(holdAndPay.bind(null, tripId), {} as { error?: string });
  const [seat, setSeat] = useState<number | null>(null);
  const t = new Set(taken);
  return (
    <form action={action} className="space-y-4">
      <div>
        <p className="label mb-2 flex items-center justify-between">Seat<span className="text-[11px] font-normal normal-case text-snow/45">{seats - t.size} free</span></p>
        <div className="grid grid-cols-5 gap-2 rounded-2xl bg-fg/[0.03] p-3 ring-1 ring-fg/[0.06] sm:grid-cols-6" data-testid="seat-map">
          {Array.from({ length: seats }, (_, i) => i + 1).map((n) => (
            <button type="button" key={n} disabled={t.has(n)} onClick={() => setSeat(n)} aria-pressed={seat === n}
              className={`h-11 rounded-xl text-sm font-semibold tabular transition ${t.has(n) ? "bg-fg/[0.06] text-snow/25 line-through" : seat === n ? "bg-mint text-[color:var(--sc-on-mint)] shadow-[0_8px_18px_-8px_rgba(61,220,151,.8)]" : "bg-fg/[0.06] ring-1 ring-fg/10 hover:bg-fg/10"}`}>{n}</button>
          ))}
        </div>
        <input type="hidden" name="seat" value={seat ?? ""} />
      </div>
      <label className="label">Full name<input name="name" required minLength={2} className="field" autoComplete="name" /></label>
      <label className="label">Phone<input name="phone" required inputMode="tel" className="field" placeholder="0803 000 0000" autoComplete="tel" /></label>
      <label className="label">NIN (optional)<input name="nin" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} className="field" placeholder="11 digits, leave blank if you don't have it" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="label">Next of kin<input name="nokName" required className="field" /></label>
        <label className="label">Next of kin phone<input name="nokPhone" required inputMode="tel" className="field" /></label>
      </div>
      <label className="label">Relationship (optional)<input name="nokRelationship" className="field" /></label>
      <label className="flex items-start gap-3 rounded-xl bg-fg/[0.04] p-3 text-sm"><input type="checkbox" name="consent" className="mt-0.5 h-5 w-5 shrink-0 accent-[#3DDC97]" /> I agree that the operator and Safe Corridor keep these details for this trip (90 days) and contact my next of kin only if there is a confirmed emergency.</label>
      <fieldset className="rounded-xl bg-fg/[0.04] p-3 text-sm">
        <legend className="label mb-2">Payment</legend>
        <label className="flex items-start gap-3 py-1"><input type="radio" name="pay" value="full" defaultChecked className="mt-0.5 accent-[#3DDC97]" />Pay the full fare now</label>
        <label className="flex items-start gap-3 py-1"><input type="radio" name="pay" value="deposit" className="mt-0.5 accent-[#3DDC97]" />Hold with a 20% deposit, pay the rest at the park</label>
      </fieldset>
      {state.error && <p role="alert" className="rounded-xl bg-alert/10 px-3 py-2.5 text-sm text-alert ring-1 ring-alert/25">{state.error}</p>}
      <button disabled={pending || seat == null} className="btn btn-primary btn-lg w-full">{pending ? "Holding seat…" : seat ? `Hold seat ${seat} and pay` : "Pick a seat"}</button>
      <p className="text-center text-xs text-snow/50">The seat is held for {holdMinutes} minutes while you pay.</p>
      <FrscNotice />
    </form>
  );
}
