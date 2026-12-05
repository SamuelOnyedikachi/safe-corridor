import Link from "next/link";
import type { Viewer } from "@/lib/auth";
import { navFor } from "@/lib/nav";
import { canSeeDashboard } from "@/lib/permissions";
import { canUseMessages } from "@/lib/messages";
import { Logo } from "./Logo";
import { NavIcon } from "./nav/Icon";
import { MessagesButton } from "./messages/MessagesButton";
import { ChevronDown } from "lucide-react";

export { navFor } from "@/lib/nav";

const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Operator control", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park", finance: "Finance",
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * Staff top bar. Order: site name, Live map, Control room, then the rest. Icons sit on soft tinted tiles.
 * Top right: messages (with a live unread badge) and the user's name; the name opens My account, where Sign out lives.
 * `dark` is kept for old call sites; the bar follows the site theme (which follows the map style).
 */
export function StaffHeader({ v, active }: { v: Viewer; active?: string; dark?: boolean }) {
  const roleLabel = v.isSuperAdmin ? "Super admin" : [...new Set(v.memberships.map((m) => ROLE_LABEL[m.role]))].join(", ");
  const org = [...new Set(v.memberships.map((m) => m.tenantName))].slice(0, 2).join(" · ");
  const { main, admin } = navFor(v);
  const isOn = (h: string) => active === h || (!!active && h !== "/" && active.startsWith(h + "/"));
  const adminActive = admin.some((a) => isOn(a.href));
  const link = (on: boolean) => `group flex items-center gap-1.5 rounded-xl py-1 pl-1 pr-2 font-medium whitespace-nowrap transition-colors sm:gap-2 sm:pr-3 ${on ? "bg-fg/10 text-snow" : "text-snow/70 hover:bg-fg/5 hover:text-snow"}`;
  return (
    <header className="sc-header relative z-40 flex h-14 shrink-0 items-center gap-2 border-b border-fg/5 bg-night/95 px-3 text-snow backdrop-blur sm:gap-3 sm:px-4">
      <Link href={canSeeDashboard(v) ? "/dashboard" : "/control"} className="shrink-0" aria-label="Safe Corridor home"><Logo light className="text-[15px]" compactOnMobile /></Link>
      <nav className="ml-1 flex min-w-0 items-center gap-1 overflow-x-auto text-sm [scrollbar-width:none]" aria-label="Main">
        {main.map((n) => (
          <Link key={n.href} href={n.href} title={n.label} aria-label={n.label} aria-current={isOn(n.href) ? "page" : undefined} className={link(isOn(n.href))} data-nav={n.href}>
            <NavIcon name={n.icon} active={isOn(n.href)} size="sm" /><span className={n.href === "/" || n.href === "/control" ? "hidden sm:inline" : "hidden xl:inline"}>{n.label}</span>
          </Link>
        ))}
        {admin.length > 0 && (
          <details className="sc-menu relative">
            <summary className={`${link(adminActive)} cursor-pointer`}><NavIcon name="SlidersHorizontal" active={adminActive} size="sm" /><span className="hidden xl:inline">Admin</span><ChevronDown aria-hidden className="h-3.5 w-3.5 opacity-60" /></summary>
            <div className="sc-pop fixed z-50 mt-2 w-64 rounded-2xl border border-line bg-panel/95 p-1.5 text-snow shadow-2xl backdrop-blur">
              {admin.map((n) => (
                <Link key={n.href} href={n.href} className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm transition-colors ${isOn(n.href) ? "bg-fg/10" : "hover:bg-fg/5"}`}>
                  <NavIcon name={n.icon} active={isOn(n.href)} size="sm" />{n.label}
                </Link>
              ))}
            </div>
          </details>
        )}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-2 text-xs">
        <MessagesButton enabled={canUseMessages(v)} />
        <Link href="/account" className={`flex items-center gap-2 rounded-xl py-1 pl-1 pr-1 transition-colors hover:bg-fg/5 sm:pr-2.5 ${active === "/account" ? "bg-fg/10" : ""}`} title="My account" data-testid="account-link">
          <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-fg/10 to-fg/5 text-[11px] font-semibold text-snow ring-1 ring-fg/10">{initials(v.user.displayName)}</span>
          <span className="hidden text-left leading-tight sm:block">
            <span className="block font-semibold">{v.user.displayName}</span>
            <span className="block max-w-[220px] truncate text-snow/50">{roleLabel}{org ? ` · ${org}` : ""}</span>
          </span>
        </Link>
      </div>
    </header>
  );
}
