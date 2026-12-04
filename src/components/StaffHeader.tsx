import Link from "next/link";
import type { Viewer } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import { canAdminister, canManageAdvisories, canSeeReports, canSeeDashboard, canManageParks, canSeeDirectory, canImport } from "@/lib/permissions";
import { Logo } from "./Logo";

const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Operator control", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park", finance: "Finance",
};

/** Main links (always visible) and admin links (grouped under "Admin"). */
export function navFor(v: Viewer) {
  const r = new Set(v.memberships.map((m) => m.role));
  const all = v.isSuperAdmin;
  const main: [string, string][] = [];
  if (canSeeDashboard(v)) main.push(["/dashboard", "Dashboard"]);
  main.push(["/", "Live map"]);
  if (all || r.has("central_operator") || r.has("control_operator") || r.has("agency_officer") || r.has("owner_admin")) main.push(["/control", "Control room"]);
  if (all || r.has("park_clerk") || r.has("owner_admin") || r.has("control_operator") || r.has("central_operator")) main.push(["/departures", "Departures"]);
  if (all || r.has("park_clerk") || r.has("owner_admin")) main.push(["/park", "Park"]);
  if (r.has("driver")) main.push(["/driver", "Driver"]);
  if (r.has("agency_officer")) main.push(["/app/agency", "Agency room"]);
  if (r.has("park_manager")) main.push(["/app/park", "Arrivals"]);
  if (all || r.has("finance") || r.has("owner_admin")) main.push(["/finance", "Finance"]);
  const admin: [string, string][] = [];
  if (all || r.has("owner_admin")) admin.push(["/console", "Fleet & routes"]);
  if (canManageParks(v)) admin.push(["/admin/parks", "Motor parks"]);
  if (canSeeDirectory(v)) admin.push(["/passengers", "Passengers"]);
  if (canImport(v) || r.has("park_clerk")) admin.push(["/admin/import", "Import"]);
  if (canAdminister(v)) { admin.push(["/admin/orgs", "Organisations"]); admin.push(["/admin/staff", "Staff accounts"]); }
  if (all || r.has("corridor_admin") || r.has("central_operator")) admin.push(["/admin/corridors", "Risk zones & advisories"]);
  if (canManageAdvisories(v)) admin.push(["/admin/landmarks", "Landmarks"]);
  if (all || r.has("owner_admin") || r.has("park_clerk")) admin.push(["/admin/schedules", "Schedules"]);
  if (canSeeReports(v)) admin.push(["/reports", "Reports"]);
  if (all) { admin.push(["/admin/settings", "Platform settings"]); admin.push(["/admin/audit", "Audit log"]); }
  // AI pages: the settings page is always there for the super admin; the rest only when AI_PROVIDER is set.
  const aiEnv = !!process.env.AI_PROVIDER && process.env.AI_PROVIDER !== "off";
  if (aiEnv && canAdminister(v)) admin.push(["/admin/duplicates", "Duplicates"]);
  if (all) admin.push(["/admin/ai", "AI assistance"]);
  return { main, admin };
}

export function StaffHeader({ v, active, dark = true }: { v: Viewer; active?: string; dark?: boolean }) {
  const roleLabel = v.isSuperAdmin ? "Super admin" : [...new Set(v.memberships.map((m) => ROLE_LABEL[m.role]))].join(", ");
  const org = [...new Set(v.memberships.map((m) => m.tenantName))].slice(0, 2).join(" · ");
  const { main, admin } = navFor(v);
  const adminActive = admin.some(([h]) => active === h || (active && active.startsWith(h + "/")));
  const link = (on: boolean) => `rounded-md px-3 py-1.5 font-medium whitespace-nowrap ${on ? (dark ? "bg-slate2 text-snow" : "bg-ink text-white") : dark ? "text-snow/70 hover:text-snow" : "text-ink/70 hover:text-ink"}`;
  return (
    <header className={`relative z-40 flex h-14 shrink-0 items-center gap-3 border-b px-4 ${dark ? "border-white/5 bg-[#0B1426]/95 text-snow backdrop-blur" : "border-black/10 bg-white text-ink"}`}>
      <Link href={canSeeDashboard(v) ? "/dashboard" : "/control"} className="shrink-0"><Logo light={dark} className="text-[15px]" /></Link>
      <nav className="ml-1 flex min-w-0 items-center gap-1 overflow-x-auto text-sm" aria-label="Main">
        {main.map(([href, label]) => <Link key={href} href={href} className={`${link(active === href)} ${href === "/" ? "hidden sm:block" : ""}`}>{label}</Link>)}
        {admin.length > 0 && (
          <details className="sc-menu relative">
            <summary className={`${link(adminActive)} flex cursor-pointer items-center gap-1`}>Admin <span aria-hidden className="text-[10px] opacity-60">▾</span></summary>
            <div className="fixed z-50 mt-2 w-56 rounded-xl border border-white/10 bg-[#0E1930]/95 p-1.5 text-snow shadow-2xl backdrop-blur">
              {admin.map(([href, label]) => (
                <Link key={href} href={href} className={`block rounded-lg px-3 py-2 text-sm ${active === href ? "bg-white/10" : "hover:bg-white/5"}`}>{label}</Link>
              ))}
            </div>
          </details>
        )}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-3 text-xs">
        <Link href="/account" className="hidden text-right leading-tight hover:opacity-80 sm:block" title="My account">
          <div className="font-semibold">{v.user.displayName}</div>
          <div className={dark ? "text-snow/50" : "text-ink/50"}>{roleLabel}{org ? ` · ${org}` : ""}</div>
        </Link>
        <Link href="/account" className={`btn btn-ghost !px-3 !py-1.5 text-xs sm:hidden ${dark ? "" : "!border-black/15"}`}>Account</Link>
        <form action={logout}><button className={`btn btn-ghost !px-3 !py-1.5 text-xs ${dark ? "" : "!border-black/15"}`}>Sign out</button></form>
      </div>
    </header>
  );
}
