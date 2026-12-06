import "server-only";
import Link from "next/link";
import { listSwitcherAccounts, MAX_DEVICE_ACCOUNTS } from "@/lib/deviceSession";
import { peekLoginNotice } from "@/lib/loginNotice";
import { signOutAccount, signOutEveryAccount, switchAccount } from "@/app/account/switch-actions";
import { LogOut, Plus, RefreshCw } from "lucide-react";

export async function LoginNotice() {
  const text = await peekLoginNotice();
  if (!text) return null;
  return <p className="mx-auto max-w-5xl px-3 py-2 text-center text-sm text-snow/80" role="status">{text}.</p>;
}

export async function AccountMenu({ variant = "staff", addNext = "/account" }: { variant?: "staff" | "app"; addNext?: string }) {
  const accounts = await listSwitcherAccounts();
  if (!accounts.length) return null;
  const active = accounts.find((a) => a.isActive) ?? accounts[0]!;
  const atCap = accounts.length >= MAX_DEVICE_ACCOUNTS;
  const pop = variant === "app"
    ? "sc-pop absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-line bg-panel/95 p-1.5 text-snow shadow-2xl backdrop-blur"
    : "sc-pop fixed right-3 z-50 mt-2 w-72 rounded-2xl border border-line bg-panel/95 p-1.5 text-snow shadow-2xl backdrop-blur sm:right-4";
  return (
    <details className="sc-menu relative" data-testid="account-menu">
      <summary
        className={`flex cursor-pointer items-center gap-2 rounded-xl py-1 pl-1 transition-colors hover:bg-fg/5 ${variant === "staff" ? "pr-1 sm:pr-2.5" : "pr-1"}`}
        title={`${active.displayName} · Switch account`}
        data-testid="account-menu-summary"
      >
        <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-fg/10 to-fg/5 text-[11px] font-semibold text-snow ring-1 ring-fg/10">{active.initials}</span>
        {variant === "staff" && (
          <span className="hidden text-left leading-tight sm:block">
            <span className="block font-semibold">{active.displayName}</span>
            <span className="block max-w-[220px] truncate text-snow/50">{active.roleLabel}{active.org ? ` · ${active.org}` : ""}</span>
          </span>
        )}
      </summary>
      <div className={pop}>
        <p className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">
          {accounts.length} account{accounts.length === 1 ? "" : "s"} on this device
        </p>
        <ul className="max-h-80 overflow-y-auto">
          {accounts.map((a) => (
            <li key={a.userId} className={`rounded-xl ${a.isActive ? "bg-fg/10" : "hover:bg-fg/5"}`}>
              <div className="flex items-start gap-2 px-2 py-2">
                <span aria-hidden className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-fg/10 to-fg/5 text-[11px] font-semibold">{a.initials}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{a.displayName}{a.isActive ? " · current" : ""}</p>
                  <p className="truncate text-xs text-snow/50">{a.roleLabel}{a.org ? ` · ${a.org}` : ""}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {!a.isActive && (
                      <form action={switchAccount}>
                        <input type="hidden" name="userId" value={a.userId} />
                        <button className="btn btn-ghost btn-sm !h-7 !px-2 text-xs" data-testid={`switch-${a.userId}`}>
                          <RefreshCw className="h-3 w-3" />Switch
                        </button>
                      </form>
                    )}
                    <form action={signOutAccount}>
                      <input type="hidden" name="userId" value={a.userId} />
                      <button className="btn btn-ghost btn-sm !h-7 !px-2 text-xs text-alert/90" data-testid={`signout-${a.userId}`}>
                        <LogOut className="h-3 w-3" />Sign out
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-1 border-t border-fg/10 pt-1">
          {variant === "staff" && <Link href="/account" className="flex items-center gap-2 rounded-xl px-2 py-2 text-sm hover:bg-fg/5" data-testid="account-link">My account</Link>}
          {atCap ? (
            <p className="px-2 py-2 text-xs text-snow/50">This device already has {MAX_DEVICE_ACCOUNTS} accounts signed in.</p>
          ) : (
            <Link href={`/login?add=1&next=${encodeURIComponent(addNext)}`} className="flex items-center gap-2 rounded-xl px-2 py-2 text-sm hover:bg-fg/5" data-testid="add-account">
              <Plus className="h-4 w-4" />Add account
            </Link>
          )}
          <form action={signOutEveryAccount}>
            <button className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-alert hover:bg-fg/5" data-testid="sign-out-all">
              <LogOut className="h-4 w-4" />Sign out all
            </button>
          </form>
        </div>
      </div>
    </details>
  );
}

export async function AccountSwitchPanel({ addNext = "/app" }: { addNext?: string }) {
  const accounts = await listSwitcherAccounts();
  if (accounts.length < 2) return null;
  return (
    <section className="card p-4" data-testid="account-switch-panel">
      <p className="text-sm font-semibold">Switch account</p>
      <p className="mt-0.5 text-xs text-snow/50">{accounts.length} signed in on this device</p>
      <ul className="mt-3 space-y-2">
        {accounts.map((a) => (
          <li key={a.userId} className="flex items-center gap-2">
            <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg/10 text-[11px] font-semibold">{a.initials}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{a.displayName}{a.isActive ? " · current" : ""}</span>
              <span className="block truncate text-xs text-snow/50">{a.roleLabel}</span>
            </span>
            {!a.isActive && (
              <form action={switchAccount}>
                <input type="hidden" name="userId" value={a.userId} />
                <button className="btn btn-ghost btn-sm">Switch</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs">
        {!accounts.length || accounts.length >= MAX_DEVICE_ACCOUNTS ? null : <Link href={`/login?add=1&next=${encodeURIComponent(addNext)}`} className="underline-offset-2 hover:underline">Add account</Link>}
      </p>
    </section>
  );
}
