"use client";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, LogOut, Plus } from "lucide-react";
import { signOutAccount, signOutEveryAccount, switchAccount } from "@/app/account/switch-actions";

export type SwitcherRow = {
  userId: string;
  displayName: string;
  portfolio: string;
  initials: string;
  isActive: boolean;
  isSuperAdmin: boolean;
};

const TONES = ["#1e8e3e", "#c5221f", "#1a73e8", "#9334e6", "#e37400", "#0d7377", "#c2185b", "#3949ab"];
function tone(id: string) {
  let h = 0;
  for (const c of id) h = (h + c.charCodeAt(0) * 17) % 997;
  return TONES[h % TONES.length]!;
}

function Avatar({ initials, id, size }: { initials: string; id: string; size: "sm" | "lg" }) {
  const dim = size === "lg" ? "h-14 w-14 text-lg" : "h-9 w-9 text-[11px]";
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${dim}`} style={{ background: tone(id) }}>{initials}</span>
  );
}

function SuperBadge() {
  return <span className="inline-flex shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-snow/80">Super admin</span>;
}

export function AccountSwitcher({
  accounts, variant = "staff", addNext, atCap, maxAccounts,
}: {
  accounts: SwitcherRow[];
  variant?: "staff" | "app" | "panel";
  addNext: string;
  atCap: boolean;
  maxAccounts: number;
}) {
  const active = accounts.find((a) => a.isActive) ?? accounts[0];
  if (!active) return null;
  if (variant === "panel") return <Card accounts={accounts} active={active} addNext={addNext} atCap={atCap} maxAccounts={maxAccounts} />;
  return <Menu accounts={accounts} active={active} addNext={addNext} atCap={atCap} maxAccounts={maxAccounts} variant={variant} />;
}

function Menu({ accounts, active, addNext, atCap, maxAccounts, variant }: {
  accounts: SwitcherRow[]; active: SwitcherRow; addNext: string; atCap: boolean; maxAccounts: number; variant: "staff" | "app";
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const labelId = useId();
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="relative" ref={root} data-testid="account-menu">
      <button
        type="button"
        className={`flex items-center gap-2 rounded-xl py-1 pl-1 transition-colors hover:bg-fg/5 ${variant === "staff" ? "pr-1 sm:pr-2.5" : "pr-1"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? labelId : undefined}
        title={`${active.displayName} · Switch account`}
        data-testid="account-menu-summary"
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar initials={active.initials} id={active.userId} size="sm" />
        {variant === "staff" && (
          <span className="hidden text-left leading-tight sm:block">
            <span className="flex items-center gap-1.5">
              <span className="font-semibold text-snow">{active.displayName}</span>
              {active.isSuperAdmin && <SuperBadge />}
            </span>
            <span className="block max-w-[220px] truncate text-snow/50">{active.portfolio}</span>
          </span>
        )}
      </button>
      {open && (
        <div id={labelId} className="sc-pop absolute right-0 z-50 mt-2 w-[20.5rem] origin-top-right" role="menu" aria-label="Switch account">
          <Card accounts={accounts} active={active} addNext={addNext} atCap={atCap} maxAccounts={maxAccounts} onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function Card({ accounts, active, addNext, atCap, maxAccounts, onClose }: {
  accounts: SwitcherRow[]; active: SwitcherRow; addNext: string; atCap: boolean; maxAccounts: number; onClose?: () => void;
}) {
  const others = accounts.filter((a) => !a.isActive);
  return (
    <div className="overflow-hidden rounded-[28px] border border-fg/10 bg-[#1b2330] p-2 text-snow shadow-2xl ring-1 ring-white/5">
      <div className="flex items-start gap-3 rounded-2xl px-3 pb-3 pt-2">
        <Avatar initials={active.initials} id={active.userId} size="lg" />
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold leading-tight">{active.displayName}</span>
            {active.isSuperAdmin && <SuperBadge />}
          </p>
          <p className="mt-0.5 truncate text-sm text-snow/55">{active.portfolio}</p>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
            <form action={signOutAccount}>
              <input type="hidden" name="userId" value={active.userId} />
              <button type="submit" className="text-snow/70 underline-offset-2 hover:text-snow hover:underline" data-testid={`signout-${active.userId}`}>Sign out</button>
            </form>
            <Link href="/account" className="text-snow/70 underline-offset-2 hover:text-snow hover:underline" data-testid="account-link" onClick={onClose}>My account</Link>
            <Link href="/account#devices" className="text-snow/70 underline-offset-2 hover:text-snow hover:underline" onClick={onClose}>Devices</Link>
          </div>
        </div>
        {onClose && (
          <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-snow/60 hover:bg-fg/10 hover:text-snow" aria-label="Close account menu" onClick={onClose}>
            <ChevronDown className="h-5 w-5 rotate-180" />
          </button>
        )}
      </div>
      {others.length > 0 && (
        <ul className="max-h-64 space-y-1 overflow-y-auto px-1 pb-1">
          {others.map((a) => (
            <li key={a.userId}>
              <form action={switchAccount}>
                <input type="hidden" name="userId" value={a.userId} />
                <button
                  type="submit"
                  role="menuitem"
                  className="flex w-full items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.08]"
                  data-testid={`switch-${a.userId}`}
                >
                  <Avatar initials={a.initials} id={a.userId} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{a.displayName}</span>
                      {a.isSuperAdmin && <SuperBadge />}
                    </span>
                    <span className="block truncate text-xs text-snow/50">{a.portfolio}</span>
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 border-t border-fg/10 px-1 pt-1">
        {atCap ? (
          <p className="px-3 py-2.5 text-xs text-snow/50">This device already has {maxAccounts} accounts signed in.</p>
        ) : (
          <Link
            href={`/login?add=1&next=${encodeURIComponent(addNext)}`}
            role="menuitem"
            className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium hover:bg-white/[0.06]"
            data-testid="add-account"
            onClick={onClose}
          >
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06]"><Plus className="h-4 w-4" /></span>
            Add another account
          </Link>
        )}
        <form action={signOutEveryAccount}>
          <button type="submit" role="menuitem" className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium hover:bg-white/[0.06]" data-testid="sign-out-all">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06]"><LogOut className="h-4 w-4" /></span>
            Sign out of all accounts
          </button>
        </form>
      </div>
    </div>
  );
}
