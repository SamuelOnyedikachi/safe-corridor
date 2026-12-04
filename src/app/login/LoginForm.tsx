"use client";
import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(login, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <div><label className="label" htmlFor="u">Username or email</label><input id="u" name="username" autoComplete="username" required className="field" /></div>
      <div><label className="label" htmlFor="p">Password</label><input id="p" name="password" type="password" autoComplete="current-password" required className="field" /></div>
      {state.error && <p className="rounded-md bg-alert/10 px-3 py-2 text-sm font-medium text-alert">{state.error}</p>}
      <button className="btn btn-ink w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
