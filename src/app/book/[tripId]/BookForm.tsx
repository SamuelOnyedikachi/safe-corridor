"use client";
import { useActionState, useState } from "react";
import { holdAndPay } from "../actions";

export function BookForm({ tripId, seats, taken, holdMinutes }: { tripId: string; seats: number; taken: number[]; holdMinutes: number }) {
  const [state, action, pending] = useActionState(holdAndPay.bind(null, tripId), {} as { error?: string });
  const [seat, setSeat] = useState<number | null>(null);
  const t = new Set(taken);
  return (
    <form action={action} className="space-y-4">
      <div>
        <p className="label mb-2">Seat</p>
        <div className="grid grid-cols-6 gap-2" data-testid="seat-map">
          {Array.from({ length: seats }, (_, i) => i + 1).map((n) => (
            <button type="button" key={n} disabled={t.has(n)} onClick={() => setSeat(n)} aria-pressed={seat === n}
              className={`h-10 rounded-lg text-sm font-semibold tabular ${t.has(n) ? "bg-black/10 text-ink/30 line-through" : seat === n ? "bg-safe text-night" : "bg-black/5 hover:bg-black/10"}`}>{n}</button>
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
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" className="mt-1" /> I agree that the operator and Safe Corridor keep these details for this trip (90 days) and contact my next of kin only if there is a confirmed emergency.</label>
      {state.error && <p className="text-sm text-alert">{state.error}</p>}
      <button disabled={pending || seat == null} className="btn btn-mint w-full">{pending ? "Holding seat…" : seat ? `Hold seat ${seat} and pay` : "Pick a seat"}</button>
      <p className="text-center text-xs text-ink/50">The seat is held for {holdMinutes} minutes while you pay.</p>
    </form>
  );
}
