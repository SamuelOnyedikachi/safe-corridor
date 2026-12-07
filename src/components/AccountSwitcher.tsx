"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronDown, LogOut, MonitorSmartphone, Plus, UserCog } from "lucide-react";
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
  return <span className="inline-flex shrink-0 rounded-full bg-fg/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-snow/70">Super admin</span>;
}

const ICON_BTN = "grid h-7 w-7 shrink-0 place-items-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-mint/50";

function IconTip({ text, x, y }: { text: string; x: number; y: number }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <span role="tooltip" className="pointer-events-none fixed z-[200] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-abyss px-1.5 py-0.5 text-[10.5px] text-snow shadow ring-1 ring-line" style={{ left: x, top: y - 6 }}>{text}</span>,
    document.body,
  );
}

function ActionIcon({ label, className, children, onTip, ...rest }: {
  label: string; className?: string; children: ReactNode;
  onTip: (text: string | null, el: HTMLElement | null) => void;
} & ({ href: string; onClick?: () => void; "data-testid"?: string } | { type: "submit"; "data-testid"?: string })) {
  const show = (el: HTMLElement) => onTip(label, el);
  const hide = () => onTip(null, null);
  const cls = `${ICON_BTN} ${className ?? ""}`;
  const ev = { onMouseEnter: (e: { currentTarget: HTMLElement }) => show(e.currentTarget), onMouseLeave: hide, onFocus: (e: { currentTarget: HTMLElement }) => show(e.currentTarget), onBlur: hide };
  if ("href" in rest) {
    return <Link href={rest.href} aria-label={label} className={cls} data-testid={rest["data-testid"]} onClick={rest.onClick} {...ev}>{children}</Link>;
  }
  return <button type="submit" aria-label={label} className={cls} data-testid={rest["data-testid"]} {...ev}>{children}</button>;
}

type MenuVariant = "staff" | "app" | "map";

export function AccountSwitcher({
  accounts, variant = "staff", addNext, atCap, maxAccounts,
}: {
  accounts: SwitcherRow[];
  variant?: MenuVariant | "panel";
  addNext: string;
  atCap: boolean;
  maxAccounts: number;
}) {
  const active = accounts.find((a) => a.isActive) ?? accounts[0];
  if (!active) return null;
  if (variant === "panel") return <Card accounts={accounts} active={active} addNext={addNext} atCap={atCap} maxAccounts={maxAccounts} />;
  return <Menu accounts={accounts} active={active} addNext={addNext} atCap={atCap} maxAccounts={maxAccounts} variant={variant} />;
}

/**
 * Where the name and role line sit beside the photo. Below that width only the photo shows; hovering (or focusing) it shows
 * the name and role · organisation, and a click opens the full card. The app header is always narrow, so it is photo only.
 */
const NAME_AT: Record<MenuVariant, { name: string; tip: string }> = {
  staff: { name: "hidden lg:block", tip: "lg:hidden" },
  map: { name: "hidden xl:block", tip: "xl:hidden" },
  app: { name: "hidden", tip: "" },
};

function Menu({ accounts, active, addNext, atCap, maxAccounts, variant }: {
  accounts: SwitcherRow[]; active: SwitcherRow; addNext: string; atCap: boolean; maxAccounts: number; variant: MenuVariant;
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
  const at = NAME_AT[variant];
  const shell = variant === "map" ? "sc-glass h-11 rounded-2xl pl-1.5 ring-1 ring-fg/10 hover:bg-fg/10" : "rounded-xl py-1 pl-1 hover:bg-fg/5";
  return (
    <div className="group/acct relative shrink-0" ref={root} data-testid="account-menu">
      <button
        type="button"
        className={`flex items-center gap-2 transition-colors ${shell} ${variant === "app" ? "pr-1" : variant === "map" ? "pr-1.5 xl:pr-3" : "pr-1 lg:pr-2.5"}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? labelId : undefined}
        aria-label={`${active.displayName}, ${active.portfolio}. Account menu`}
        data-testid="account-menu-summary"
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar initials={active.initials} id={active.userId} size="trigger" />
        <span className={`${at.name} min-w-0 text-left leading-tight`} data-testid="account-menu-name">
          <span className="flex items-center gap-1.5">
            <span className="max-w-[180px] truncate text-sm font-semibold text-snow">{active.displayName}</span>
            {active.isSuperAdmin && <SuperBadge />}
          </span>
          <span className="block max-w-[220px] truncate text-[11px] text-snow/50">{active.portfolio}</span>
        </span>
      </button>
      {!open && (
        <span role="tooltip" className={`pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-max max-w-[240px] rounded-xl border border-line bg-[var(--sc-surface-solid)] px-2.5 py-1.5 text-left opacity-0 shadow-xl transition-opacity group-hover/acct:opacity-100 group-focus-within/acct:opacity-100 ${at.tip}`} data-testid="account-hover">
          <span className="flex items-center gap-1.5"><span className="truncate text-[13px] font-semibold text-snow">{active.displayName}</span>{active.isSuperAdmin && <SuperBadge />}</span>
          <span className="block truncate text-[11px] text-snow/55">{active.portfolio}</span>
        </span>
      )}
      {open && (
        <div id={labelId} className="sc-pop absolute right-0 z-50 mt-1.5 w-[min(18rem,calc(100vw-16px))] origin-top-right" role="menu" aria-label="Switch account">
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
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const onTip = (text: string | null, el: HTMLElement | null) => {
    if (!text || !el) { setTip(null); return; }
    const r = el.getBoundingClientRect();
    setTip({ text, x: r.left + r.width / 2, y: r.top });
  };
  const soft = "bg-fg/10 text-snow/75 hover:bg-fg/15 hover:text-snow";
  const danger = "bg-alert/15 text-alert hover:bg-alert/25";
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-[var(--sc-surface-solid)] p-1.5 text-snow shadow-2xl ring-1 ring-fg/10">
      {tip && <IconTip text={tip.text} x={tip.x} y={tip.y} />}
      <div className="flex items-start gap-2 rounded-xl px-2 pb-2 pt-1.5">
        <Avatar initials={active.initials} id={active.userId} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1">
            <span className="truncate text-[13px] font-semibold leading-tight">{active.displayName}</span>
            {active.isSuperAdmin && <SuperBadge />}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-snow/55">{active.portfolio}</p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <form action={signOutAccount} className="m-0 inline-flex">
              <input type="hidden" name="userId" value={active.userId} />
              <ActionIcon label="Sign out" className={danger} onTip={onTip} type="submit" data-testid={`signout-${active.userId}`}><LogOut className="h-3.5 w-3.5" /></ActionIcon>
            </form>
            <ActionIcon label="My account" className={soft} onTip={onTip} href="/account" data-testid="account-link" onClick={onClose}><UserCog className="h-3.5 w-3.5" /></ActionIcon>
            <ActionIcon label="Devices" className={soft} onTip={onTip} href="/account#devices" onClick={onClose}><MonitorSmartphone className="h-3.5 w-3.5" /></ActionIcon>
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
                  className="flex w-full items-center gap-2 rounded-xl bg-fg/[.04] px-2 py-1.5 text-left transition-colors hover:bg-fg/[.08]"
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
            className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] font-medium hover:bg-fg/[.06]"
            data-testid="add-account"
            onClick={onClose}
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-fg/10"><Plus className="h-3.5 w-3.5" /></span>
            Add another account
          </Link>
        )}
        <form action={signOutEveryAccount}>
          <button type="submit" role="menuitem" className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] font-medium hover:bg-fg/[.06]" data-testid="sign-out-all">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-fg/10"><LogOut className="h-3.5 w-3.5" /></span>
            Sign out of all accounts
          </button>
        </form>
      </div>
    </div>
  );
}
