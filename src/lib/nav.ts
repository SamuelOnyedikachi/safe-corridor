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

/**
 * Main links (always visible) and admin links (grouped under "Admin"). "Live map" comes straight after the site name,
 * then "Control room" for those who may use it; the rest follow.
 */
export function navFor(v: Viewer) {
  const r = new Set(v.memberships.map((m) => m.role));
  const all = v.isSuperAdmin;
  const main: NavItem[] = [item("/", "Live map")];
  if (canUseControlRoom(v)) main.push(item("/control", "Control room"));
  if (canSeeConvoys(v)) main.push(item("/control/convoys", "Convoys"));
  if (canSeeDashboard(v)) main.push(item("/dashboard", "Dashboard"));
  if (all || r.has("park_clerk") || r.has("owner_admin") || r.has("control_operator") || r.has("central_operator")) main.push(item("/departures", "Departures"));
  if (all || r.has("park_clerk") || r.has("owner_admin")) main.push(item("/park", "Park"));
  if (r.has("driver")) main.push(item("/driver", "Driver"));
  if (r.has("agency_officer")) main.push(item("/app/agency", "Agency room"));
  if (r.has("park_manager")) main.push(item("/app/park", "Arrivals"));
  if (all || r.has("finance") || r.has("owner_admin")) main.push(item("/finance", "Finance"));
  const admin: NavItem[] = [];
  if (all || r.has("owner_admin")) admin.push(item("/console", "Fleet & routes"));
  if (canManageParks(v)) admin.push(item("/admin/parks", "Motor parks"));
  if (canSeeDirectory(v)) admin.push(item("/passengers", "Passengers"));
  if (canImport(v) || r.has("park_clerk")) admin.push(item("/admin/import", "Import"));
  if (canAdminister(v)) { admin.push(item("/admin/orgs", "Organisations")); admin.push(item("/admin/staff", "Staff accounts")); }
  if (all || r.has("corridor_admin") || r.has("central_operator")) admin.push(item("/admin/corridors", "Risk zones & advisories"));
  if (canManageGeofences(v)) admin.push(item("/admin/geofences", "Geofences"));
  if (canManageAdvisories(v)) { admin.push(item("/admin/landmarks", "Landmarks")); admin.push(item("/admin/landmarks/review", "Landmark review")); }
  if (all) admin.push(item("/admin/ambulances", "Ambulance providers"));
  if (all || r.has("owner_admin") || r.has("park_clerk")) admin.push(item("/admin/schedules", "Schedules"));
  if (canSeeReports(v)) admin.push(item("/reports", "Reports"));
  if (all) { admin.push(item("/admin/devices", "Signed-in devices")); admin.push(item("/admin/settings", "Platform settings")); admin.push(item("/admin/audit", "Audit log")); }
  // AI pages: the settings page is always there for the super admin; the rest only when AI_PROVIDER is set.
  const aiEnv = !!process.env.AI_PROVIDER && process.env.AI_PROVIDER !== "off";
  if (aiEnv && canAdminister(v)) admin.push(item("/admin/duplicates", "Duplicates"));
  if (all) admin.push(item("/admin/ai", "AI assistance"));
  return { main, admin };
}

/** Every page this viewer may open from the menus (used to validate links the AI assistant offers). */
export function allowedPages(v: Viewer): NavItem[] {
  const { main, admin } = navFor(v);
  const extra = canUseControlRoom(v) ? [item("/control/search", "Incident search"), item("/control/reports", "Reports inbox")] : [];
  return [...main, ...admin, ...extra, item("/account", "My account")];
}
