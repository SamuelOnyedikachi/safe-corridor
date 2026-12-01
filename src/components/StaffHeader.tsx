import Link from "next/link";
import type { Viewer } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import { Logo } from "./Logo";

const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Operator control", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency", central_operator: "Central 24/7", corridor_admin: "Corridor admin",
};

export function navFor(v: Viewer) {
  const r = new Set(v.memberships.map((m) => m.role));
  const all = v.isSuperAdmin;
  const items: [string, string][] = [["/", "Live map"]];
  if (all || r.has("central_operator") || r.has("control_operator") || r.has("agency_officer") || r.has("owner_admin")) items.push(["/control", "Control room"]);
  if (all || r.has("park_clerk") || r.has("owner_admin")) items.push(["/park", "Park"]);
  if (all || r.has("owner_admin")) items.push(["/console", "Fleet & routes"]);
  if (all || r.has("corridor_admin") || r.has("central_operator")) items.push(["/admin/corridors", "Risk corridors"]);
  if (all) items.push(["/admin/audit", "Audit log"]);
  if (r.has("driver")) items.push(["/driver", "Driver"]);
  return items;
}

export function StaffHeader({ v, active, dark = true }: { v: Viewer; active?: string; dark?: boolean }) {
  const roleLabel = v.isSuperAdmin ? "Super admin" : [...new Set(v.memberships.map((m) => ROLE_LABEL[m.role]))].join(", ");
  const org = [...new Set(v.memberships.map((m) => m.tenantName))].slice(0, 2).join(" · ");
  return (
    <header className={`flex h-14 shrink-0 items-center gap-4 border-b px-4 ${dark ? "border-white/5 bg-[#0B1426]/95 text-snow backdrop-blur" : "border-black/10 bg-white text-ink"}`}>
      <Link href="/control"><Logo light={dark} className="text-[15px]" /></Link>
      <nav className="ml-2 hidden items-center gap-1 text-sm md:flex">
        {navFor(v).map(([href, label]) => (
          <Link key={href} href={href} className={`rounded-md px-3 py-1.5 font-medium ${active === href ? (dark ? "bg-slate2 text-snow" : "bg-ink text-white") : dark ? "text-snow/70 hover:text-snow" : "text-ink/70 hover:text-ink"}`}>{label}</Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-3 text-xs">
        <div className="hidden text-right leading-tight sm:block">
          <div className="font-semibold">{v.user.displayName}</div>
          <div className={dark ? "text-snow/50" : "text-ink/50"}>{roleLabel}{org ? ` · ${org}` : ""}</div>
        </div>
        <form action={logout}><button className={`btn btn-ghost !px-3 !py-1.5 text-xs ${dark ? "" : "!border-black/15"}`}>Sign out</button></form>
      </div>
    </header>
  );
}
