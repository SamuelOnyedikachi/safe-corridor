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

function Avatar({ initials, id, size }: { initials: string; id: string; size: "sm" | "lg" | "trigger" }) {
  const dim = size === "lg" ? "h-10 w-10 text-[11px]" : size === "trigger" ? "h-8 w-8 text-[11px]" : "h-7 w-7 text-[10px]";
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${dim}`} style={{ background: tone(id) }}>{initials}</span>
  );
}

function SuperBadge() {
  return <span className="inline-flex shrink-0 rounded-full bg-white/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-snow/80">Super admin</span>;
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
        <Avatar initials={active.initials} id={active.userId} size="trigger" />
        {variant === "staff" && (
          <span className="hidden text-left leading-tight sm:block">
            <span className="flex items-center gap-1.5">
              <span className="text-sm font-semibold text-snow">{active.displayName}</span>
              {active.isSuperAdmin && <SuperBadge />}
            </span>
            <span className="block max-w-[220px] truncate text-[11px] text-snow/50">{active.portfolio}</span>
          </span>
        )}
      </button>
      {open && (
        <div id={labelId} className="sc-pop absolute right-0 z-50 mt-1.5 w-72 origin-top-right" role="menu" aria-label="Switch account">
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
  const link = "text-[11px] text-snow/70 underline-offset-2 hover:text-snow hover:underline";
  return (
    <div className="overflow-hidden rounded-2xl border border-fg/10 bg-[#1b2330] p-1.5 text-snow shadow-2xl ring-1 ring-white/5">
      <div className="flex items-start gap-2 rounded-xl px-2 pb-2 pt-1.5">
        <Avatar initials={active.initials} id={active.userId} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1">
            <span className="truncate text-[13px] font-semibold leading-tight">{active.displayName}</span>
            {active.isSuperAdmin && <SuperBadge />}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-snow/55">{active.portfolio}</p>
          <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
            <form action={signOutAccount}>
              <input type="hidden" name="userId" value={active.userId} />
              <button type="submit" className={link} data-testid={`signout-${active.userId}`}>Sign out</button>
            </form>
            <Link href="/account" className={link} data-testid="account-link" onClick={onClose}>My account</Link>
            <Link href="/account#devices" className={link} onClick={onClose}>Devices</Link>
          </div>
        </div>
        {onClose && (
          <button type="button" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-snow/60 hover:bg-fg/10 hover:text-snow" aria-label="Close account menu" onClick={onClose}>
            <ChevronDown className="h-3.5 w-3.5 rotate-180" />
          </button>
        )}
      </div>
      {others.length > 0 && (
        <ul className="max-h-52 space-y-0.5 overflow-y-auto px-0.5 pb-0.5">
          {others.map((a) => (
            <li key={a.userId}>
              <form action={switchAccount}>
                <input type="hidden" name="userId" value={a.userId} />
                <button
                  type="submit"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-xl bg-white/[0.04] px-2 py-1.5 text-left transition-colors hover:bg-white/[0.08]"
                  data-testid={`switch-${a.userId}`}
                >
                  <Avatar initials={a.initials} id={a.userId} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1">
                      <span className="truncate text-[13px] font-medium leading-tight">{a.displayName}</span>
                      {a.isSuperAdmin && <SuperBadge />}
                    </span>
                    <span className="block truncate text-[11px] text-snow/50">{a.portfolio}</span>
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-0.5 border-t border-fg/10 px-0.5 pt-0.5">
        {atCap ? (
          <p className="px-2 py-1.5 text-[11px] text-snow/50">This device already has {maxAccounts} accounts signed in.</p>
        ) : (
          <Link
            href={`/login?add=1&next=${encodeURIComponent(addNext)}`}
            role="menuitem"
            className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] font-medium hover:bg-white/[0.06]"
            data-testid="add-account"
            onClick={onClose}
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06]"><Plus className="h-3.5 w-3.5" /></span>
            Add another account
          </Link>
        )}
        <form action={signOutEveryAccount}>
          <button type="submit" role="menuitem" className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] font-medium hover:bg-white/[0.06]" data-testid="sign-out-all">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06]"><LogOut className="h-3.5 w-3.5" /></span>
            Sign out of all accounts
          </button>
        </form>
      </div>
    </div>
  );
}
