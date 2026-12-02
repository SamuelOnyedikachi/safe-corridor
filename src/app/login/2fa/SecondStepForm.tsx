"use client";
import { useActionState } from "react";
import { verifySecondStep } from "../actions";

export function SecondStepForm() {
  const [state, action, pending] = useActionState(verifySecondStep, {});
  return (
    <form action={action} className="space-y-4">
      <div><label className="label" htmlFor="code">Code</label>
        <input id="code" name="code" autoComplete="one-time-code" inputMode="text" autoFocus required maxLength={12} placeholder="123 456" className="field text-center text-lg tracking-[0.3em] tabular" /></div>
      {state.error && <p className="rounded-md bg-alert/10 px-3 py-2 text-sm font-medium text-alert">{state.error}</p>}
      <button className="btn btn-ink w-full" disabled={pending}>{pending ? "Checking…" : "Verify"}</button>
    </form>
  );
}
