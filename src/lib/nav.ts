import type { Viewer } from "./auth";
import { canManageGeofences } from "./geofence/access";
import { canAdminister, canManageAdvisories, canSeeReports, canSeeDashboard, canManageParks, canSeeDirectory, canImport } from "./permissions";

/** Icon keys (lucide names, resolved in components/nav/icons) and soft tint tone for each page. */
export type NavTone = "mint" | "sky" | "amber" | "alert" | "violet" | "mute";
export type NavItem = { href: string; label: string; icon: string; tone: NavTone };

export const NAV_META: Record<string, { icon: string; tone: NavTone }> = {
  "/": { icon: "Map", tone: "mint" },
  "/control": { icon: "Radar", tone: "alert" },
  "/dashboard": { icon: "LayoutDashboard", tone: "sky" },
  "/departures": { icon: "CalendarClock", tone: "amber" },
  "/park": { icon: "BusFront", tone: "mint" },
  "/driver": { icon: "CarFront", tone: "sky" },
  "/app/agency": { icon: "Siren", tone: "alert" },
  "/app/park": { icon: "MapPin", tone: "mint" },
  "/finance": { icon: "Wallet", tone: "violet" },
  "/console": { icon: "Truck", tone: "sky" },
  "/admin/parks": { icon: "Landmark", tone: "mint" },
  "/passengers": { icon: "Users", tone: "sky" },
  "/admin/import": { icon: "Upload", tone: "violet" },
  "/admin/orgs": { icon: "Building2", tone: "sky" },
  "/admin/staff": { icon: "UserCog", tone: "violet" },
  "/admin/devices": { icon: "Laptop", tone: "mint" },
  "/admin/corridors": { icon: "ShieldAlert", tone: "amber" },
  "/admin/geofences": { icon: "Hexagon", tone: "violet" },
  "/admin/landmarks": { icon: "MapPin", tone: "sky" },
  "/admin/landmarks/review": { icon: "ClipboardCheck", tone: "amber" },
  "/admin/ambulances": { icon: "Ambulance", tone: "alert" },
  "/admin/schedules": { icon: "CalendarRange", tone: "amber" },
  "/reports": { icon: "ChartColumn", tone: "mint" },
  "/admin/settings": { icon: "SlidersHorizontal", tone: "mute" },
  "/admin/audit": { icon: "ScrollText", tone: "mute" },
  "/admin/duplicates": { icon: "CopyCheck", tone: "amber" },
  "/admin/ai": { icon: "Sparkles", tone: "violet" },
  "/account": { icon: "UserRound", tone: "mute" },
  "/control/search": { icon: "Search", tone: "violet" },
  "/control/reports": { icon: "Inbox", tone: "amber" },
  "/control/convoys": { icon: "Flag", tone: "sky" },
  "/lost-items": { icon: "Package", tone: "amber" },
  "/manifests": { icon: "ClipboardList", tone: "sky" },
  "/cab-rides": { icon: "CarFront", tone: "mint" },
  "/ride": { icon: "CarFront", tone: "mint" },
  "/rides": { icon: "Route", tone: "mint" },
};
const item = (href: string, label: string): NavItem => ({ href, label, ...(NAV_META[href] ?? { icon: "Map", tone: "mute" }) });
/** Icon for any page path (longest matching prefix), for page titles. */
export function metaFor(path?: string | null) {
  if (!path) return null;
  const k = Object.keys(NAV_META).filter((h) => h !== "/" && (path === h || path.startsWith(h + "/"))).sort((a, b) => b.length - a.length)[0];
  return k ? NAV_META[k] : path === "/" ? NAV_META["/"] : null;
}

export const canUseControlRoom = (v: Viewer) => {
  const r = new Set(v.memberships.map((m) => m.role));
  return v.isSuperAdmin || r.has("central_operator") || r.has("control_operator") || r.has("agency_officer") || r.has("owner_admin");
};

/** Government trips: convoy pages for the super admin, the central room, and a government group's admins and control operators. */
export const canSeeConvoys = (v: Viewer) => v.isSuperAdmin || v.memberships.some((m) => m.role === "central_operator" || (m.groupKind === "government" && (m.role === "owner_admin" || m.role === "control_operator")));

export type NavGroupId = "maps" | "operations" | "fleet" | "safety" | "admin";
export type NavGroup = { id: NavGroupId; label: string; icon: string; tone: NavTone; href: string; items: NavItem[] };

/** Top-bar groups, in order. `href` is the page the group label opens when more than one item is visible. */
const GROUP_DEFS: { id: NavGroupId; label: string; icon: string; tone: NavTone; href: string; items: string[] }[] = [
  { id: "maps", label: "Maps", icon: "Map", tone: "mint", href: "/", items: ["/", "/control", "/control/convoys"] },
  { id: "operations", label: "Operations", icon: "LayoutDashboard", tone: "sky", href: "/dashboard", items: ["/dashboard", "/departures", "/park", "/finance", "/driver", "/app/agency", "/app/park"] },
  { id: "fleet", label: "Fleet", icon: "Truck", tone: "sky", href: "/console", items: ["/console", "/admin/parks", "/passengers", "/cab-rides", "/lost-items", "/admin/import", "/admin/schedules"] },
  { id: "safety", label: "Safety", icon: "ShieldAlert", tone: "amber", href: "/admin/corridors", items: ["/manifests", "/admin/corridors", "/admin/geofences", "/admin/landmarks", "/admin/landmarks/review", "/admin/ambulances"] },
  { id: "admin", label: "Admin", icon: "SlidersHorizontal", tone: "mute", href: "/admin/orgs", items: ["/admin/orgs", "/admin/staff", "/reports", "/admin/devices", "/admin/settings", "/admin/audit", "/admin/duplicates", "/admin/ai"] },
];

/** True when `active` is this item, and not a more specific sibling (so /control is not current on /control/convoys). */
export function navItemIsActive(active: string | undefined, href: string, hrefs: string[]) {
  if (!active) return false;
  if (href === "/") return active === "/";
  if (active !== href && !active.startsWith(href + "/")) return false;
  return !hrefs.some((other) => other !== href && other.startsWith(href + "/") && (active === other || active.startsWith(other + "/")));
}

/**
 * Staff top nav as up to five groups of related pages. Empty groups are omitted; a group with one visible item is shown
 * as a plain link (the page's own label). The group label, when it is a menu, opens `href` (or the first visible item).
 */
export function navFor(v: Viewer) {
  const r = new Set(v.memberships.map((m) => m.role));
  const all = v.isSuperAdmin;
  const byHref = new Map<string, NavItem>();
  const add = (href: string, label: string) => { byHref.set(href, item(href, label)); };
  add("/", "Live map");
  if (canUseControlRoom(v)) add("/control", "Control room");
  if (canSeeConvoys(v)) add("/control/convoys", "Convoys");
  if (canSeeDashboard(v)) add("/dashboard", "Dashboard");
  if (all || r.has("park_clerk") || r.has("owner_admin") || r.has("control_operator") || r.has("central_operator")) add("/departures", "Departures");
  if (all || r.has("park_clerk") || r.has("owner_admin")) add("/park", "Park");
  if (r.has("driver")) add("/driver", "Driver");
  if (r.has("agency_officer")) add("/app/agency", "Agency room");
  if (all) add("/manifests", "Manifests");
  if (r.has("park_manager")) add("/app/park", "Arrivals");
  if (all || r.has("finance") || r.has("owner_admin")) add("/finance", "Finance");
  if (all || r.has("owner_admin")) add("/console", "Fleet & routes");
  if (canManageParks(v)) add("/admin/parks", "Motor parks");
  if (canSeeDirectory(v)) add("/passengers", "Passengers");
  if (all || r.has("owner_admin") || r.has("control_operator")) add("/cab-rides", "Cab rides");
  if (all || r.has("owner_admin") || r.has("control_operator") || r.has("park_manager")) add("/lost-items", "Left items");
  if (canImport(v) || r.has("park_clerk")) add("/admin/import", "Import");
  if (canAdminister(v)) { add("/admin/orgs", "Organisations"); add("/admin/staff", "Staff accounts"); }
  if (all || r.has("corridor_admin") || r.has("central_operator")) add("/admin/corridors", "Risk zones & advisories");
  if (canManageGeofences(v)) add("/admin/geofences", "Geofences");
  if (canManageAdvisories(v)) { add("/admin/landmarks", "Landmarks"); add("/admin/landmarks/review", "Landmark review"); }
  if (all) add("/admin/ambulances", "Ambulance providers");
  if (all || r.has("owner_admin") || r.has("park_clerk")) add("/admin/schedules", "Schedules");
  if (canSeeReports(v)) add("/reports", "Reports");
  if (all) { add("/admin/devices", "Signed-in devices"); add("/admin/settings", "Platform settings"); add("/admin/audit", "Audit log"); }
  // AI pages: the settings page is always there for the super admin; the rest only when AI_PROVIDER is set.
  const aiEnv = !!process.env.AI_PROVIDER && process.env.AI_PROVIDER !== "off";
  if (aiEnv && canAdminister(v)) add("/admin/duplicates", "Duplicates");
  if (all) add("/admin/ai", "AI assistance");

  const groups: NavGroup[] = [];
  for (const g of GROUP_DEFS) {
    const items = g.items.map((h) => byHref.get(h)).filter((x): x is NavItem => !!x);
    if (!items.length) continue;
    groups.push({ id: g.id, label: g.label, icon: g.icon, tone: g.tone, href: items.find((i) => i.href === g.href)?.href ?? items[0]!.href, items });
  }
  // main / admin kept for older call sites: operations work vs the rest.
  const main = groups.filter((g) => g.id === "maps" || g.id === "operations").flatMap((g) => g.items);
  const admin = groups.filter((g) => g.id !== "maps" && g.id !== "operations").flatMap((g) => g.items);
  return { groups, main, admin };
}

/** Every page this viewer may open from the menus (used to validate links the AI assistant offers). */
export function allowedPages(v: Viewer): NavItem[] {
  const { groups } = navFor(v);
  const extra = canUseControlRoom(v) ? [item("/control/search", "Incident search"), item("/control/reports", "Reports inbox")] : [];
  return [...groups.flatMap((g) => g.items), ...extra, item("/account", "My account"), item("/rides", "My rides"), item("/ride", "Get a ride")];
}
