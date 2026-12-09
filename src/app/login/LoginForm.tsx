"use client";
import { useActionState } from "react";
import { CircleAlert } from "lucide-react";
import { login } from "./actions";
import { PasswordInput } from "@/components/PasswordInput";

export function LoginForm({ next, add }: { next?: string; add?: boolean }) {
  const [state, action, pending] = useActionState(login, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      {add && <input type="hidden" name="add" value="1" />}
      <div>
        <label className="label" htmlFor="u">Username or email or phone number</label>
        <input id="u" name="username" autoComplete="username" required className="field" />
      </div>
      <div><label className="label" htmlFor="p">Password</label><PasswordInput id="p" name="password" autoComplete="current-password" required className="field" /></div>
      {state.error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-alert/10 px-3 py-2.5 text-sm font-medium text-alert ring-1 ring-alert/25"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{state.error}</p>}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>{pending ? "Signing in…" : add ? "Add account" : "Sign in"}</button>
    </form>
  );
}
