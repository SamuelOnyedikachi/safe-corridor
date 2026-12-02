"use client";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/components/admin/ActionForm";
import { Result } from "@/components/admin/ActionForm";
import { confirmTwoFactor } from "./actions";

/** Confirms the first authenticator code, then shows the recovery codes once. The page only refreshes after "Done". */
export function TwoFactorConfirm({ next }: { next: string | null }) {
  const [s, run, pending] = useActionState<ActionResult, FormData>(confirmTwoFactor, {});
  const router = useRouter();
  if (s.secret) {
    const codes = s.secret.split("\n");
    const file = `data:text/plain;charset=utf-8,${encodeURIComponent(`Safe Corridor recovery codes\nEach code works once.\n\n${s.secret}\n`)}`;
    return (
      <div className="rounded-lg bg-mint/10 p-4 ring-1 ring-mint/30">
        <p className="text-sm font-medium text-mint">{s.ok}</p>
        <p className="mt-1 text-xs text-snow/60">{s.secretLabel}</p>
        <ol className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm text-snow">{codes.map((c) => <li key={c} className="select-all">{c}</li>)}</ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(s.secret!)}>Copy</button>
          <a className="btn btn-ghost btn-sm" href={file} download="safe-corridor-recovery-codes.txt">Download</a>
          <button type="button" className="btn btn-mint btn-sm" onClick={() => (next ? router.push(next) : router.refresh())}>I have saved them</button>
        </div>
      </div>
    );
  }
  return (
    <form action={run} className="flex flex-wrap items-end gap-2">
      <fieldset disabled={pending} className="contents">
        <label className="block w-36"><span className="mb-1 block text-xs text-snow/60">Code</span>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus className="dark-field" /></label>
        <button className="btn btn-mint btn-sm">{pending ? "Checking…" : "Turn on"}</button>
      </fieldset>
      <Result s={s} />
    </form>
  );
}
