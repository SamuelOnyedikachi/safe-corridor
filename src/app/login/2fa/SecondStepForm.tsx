"use client";
import { useActionState } from "react";
import { CircleAlert } from "lucide-react";
import { verifySecondStep } from "../actions";

export function SecondStepForm() {
  const [state, action, pending] = useActionState(verifySecondStep, {});
  return (
    <form action={action} className="space-y-4">
      <div><label className="label" htmlFor="code">Code</label>
        <input id="code" name="code" autoComplete="one-time-code" inputMode="text" autoFocus required maxLength={12} placeholder="123 456" className="field text-center text-lg tracking-[0.3em] tabular" /></div>
      {state.error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-alert/10 px-3 py-2.5 text-sm font-medium text-alert ring-1 ring-alert/25"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{state.error}</p>}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>{pending ? "Checking…" : "Verify"}</button>
    </form>
  );
}
