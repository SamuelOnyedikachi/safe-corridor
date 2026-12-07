import type { Viewer, Role } from "./auth";

export const OPERATOR_ROLES: Role[] = ["owner_admin", "control_operator"];

export function tenantIdsWith(v: Viewer, roles: Role[]): string[] {
  return [...new Set(v.memberships.filter((m) => roles.includes(m.role)).map((m) => m.tenantId))];
}
export const has = (v: Viewer | null, roles: Role[]) => !!v && (v.isSuperAdmin || v.memberships.some((m) => roles.includes(m.role)));
export const isCentral = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "central_operator"));
export const isCorridorAdmin = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "corridor_admin"));
export const isOperator = (v: Viewer | null, tenantId?: string) => !!v && (v.isSuperAdmin || v.memberships.some((m) => OPERATOR_ROLES.includes(m.role) && (!tenantId || m.tenantId === tenantId)));
export const isClerkFor = (v: Viewer | null, tenantId: string) => !!v && (v.isSuperAdmin || v.memberships.some((m) => ["park_clerk", "owner_admin"].includes(m.role) && m.tenantId === tenantId));
export const agencyIds = (v: Viewer) => tenantIdsWith(v, ["agency_officer"]);
/** Staff: any role except drivers and ambulance crews (they only use their own apps, never staff views or data). */
export const isStaff = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role !== "driver" && m.role !== "ambulance"));
export const isAmbulanceCrew = (v: Viewer | null) => !!v && v.memberships.some((m) => m.role === "ambulance");

export type ManifestCtx = {
  activeIncident: boolean;
  agencyGranted: boolean;
  cistechRead?: "always" | "incident_only";
  /** FRSC officers see every public and private trip's manifest, with or without an incident. */
  isFrsc?: boolean;
  /** Government convoy (or a government group's trip): FRSC's standing access does not cover it. */
  govConvoy?: boolean;
  /** Trip has departed or the manifest is already sealed. */
  departed?: boolean;
  /** An approved manifest request for this viewer (CisTech or a non-FRSC agency). */
  requestApproved?: boolean;
};

/**
 * Who may open a trip's passenger manifest.
 * Automatically: super admin (everything), the operator and park on the trip, the assigned driver, and FRSC (every public
 * and private trip, any status, no incident needed; government convoys excluded).
 * CisTech and other agencies: during an open incident, with an incident grant, or after an approved request.
 * The "always" CisTech setting remains an audited override. Every view is audited.
 */
export function canViewManifest(v: Viewer | null, trip: { tenantId: string; destParkTenantIds?: string[]; driverUserId?: string | null }, ctx: ManifestCtx) {
  if (!v) return false;
  if (v.isSuperAdmin) return true;
  if (v.memberships.some((m) => ["owner_admin", "control_operator", "park_clerk"].includes(m.role) && m.tenantId === trip.tenantId)) return true;
  // Destination park manager: the trip is coming to their park (they scan passengers out).
  if (trip.destParkTenantIds?.length && v.memberships.some((m) => m.role === "park_manager" && trip.destParkTenantIds!.includes(m.tenantId))) return true;
  if (trip.driverUserId && v.user?.id && v.user.id === trip.driverUserId && v.memberships.some((m) => m.role === "driver")) return true;
  if (ctx.isFrsc && !ctx.govConvoy && v.memberships.some((m) => m.role === "agency_officer")) return true;
  const cistech = ctx.cistechRead === "always" || ctx.activeIncident || !!ctx.requestApproved;
  if (isCentral(v) && cistech) return true;
  if (v.memberships.some((m) => m.role === "agency_officer") && (ctx.agencyGranted || ctx.requestApproved)) return true;
  return false;
}

/** Only a super admin or an FRSC officer may export a sealed manifest as a PDF, and only with a recorded reason. */
export function canExportManifestPdf(v: Viewer | null, isFrsc = false) {
  if (!v) return false;
  if (v.isSuperAdmin) return true;
  return !!isFrsc && v.memberships.some((m) => m.role === "agency_officer");
}

export function manifestRoleLabel(v: Viewer, isFrsc = false): string {
  if (v.isSuperAdmin) return "super admin";
  if (isFrsc) return "FRSC officer";
  return roleHintFor(v).label;
}

/** Who may approve a manifest request for this trip: operator admin, central room, super admin. */
export function canApproveManifestRequest(v: Viewer | null, tenantId: string) {
  if (!v) return false;
  if (v.isSuperAdmin || isCentral(v)) return true;
  return v.memberships.some((m) => m.role === "owner_admin" && m.tenantId === tenantId);
}

export function homeFor(v: Viewer): string {
  if ((v.user as { accountType?: string }).accountType === "passenger") return "/app/passenger";
  const roles = new Set(v.memberships.map((m) => m.role));
  if (v.isSuperAdmin || roles.has("central_operator") || roles.has("owner_admin")) return "/dashboard";
  if (roles.has("control_operator")) return "/control";
  if (roles.has("agency_officer")) return "/app/agency";
  if (roles.has("park_clerk")) return "/park";
  if (roles.has("park_manager")) return "/app/park";
  if (roles.has("finance")) return "/finance";
  if (roles.has("driver")) return "/app/driver";
  if (roles.has("ambulance")) return "/app/ambulance";
  if (roles.has("corridor_admin")) return "/admin/corridors";
  return "/";
}

/** The role-app URL this viewer should use, or their staff home. */
export function appHomeFor(v: Viewer): string { return homeFor(v); }

export type AppRoleHint = { slug: string; label: string; href: string };

/** Friendly "you seem to be a …" card: the viewer's real role, not the page they opened. */
export function roleHintFor(v: Viewer): AppRoleHint {
  if ((v.user as { accountType?: string }).accountType === "passenger") return { slug: "passenger", label: "passenger", href: "/app/passenger" };
  const roles = new Set(v.memberships.map((m) => m.role));
  if (roles.has("driver")) return { slug: "driver", label: "driver", href: "/app/driver" };
  if (roles.has("ambulance")) return { slug: "ambulance", label: "ambulance crew member", href: "/app/ambulance" };
  if (roles.has("agency_officer")) return { slug: "agency", label: "agency officer", href: "/app/agency" };
  if (roles.has("park_manager")) return { slug: "park", label: "park manager", href: "/app/park" };
  if (roles.has("park_clerk")) return { slug: "agent", label: "boarding agent", href: "/app/agent" };
  if (v.isSuperAdmin || roles.has("central_operator") || roles.has("owner_admin") || roles.has("control_operator") || roles.has("finance") || roles.has("corridor_admin")) {
    return { slug: "staff", label: "staff member", href: homeFor(v) };
  }
  return { slug: "passenger", label: "passenger", href: "/app/passenger" };
}

/** Ops dashboard: super admin, central room, operator admins. Control operators keep /control as their landing page. */
export const canSeeDashboard = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "central_operator" || m.role === "owner_admin"));
export const canManageParks = (v: Viewer | null) => !!v && (v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).length > 0);
export const canImport = canManageParks;
export const canSeeDirectory = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => ["central_operator", "owner_admin", "control_operator", "park_clerk", "agency_officer", "park_manager"].includes(m.role)));
export const isParkManager = (v: Viewer | null) => !!v && v.memberships.some((m) => m.role === "park_manager");
export const isFinance = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "finance"));
export const isAgency = (v: Viewer | null) => !!v && v.memberships.some((m) => m.role === "agency_officer");

/* ---------- Admin scoping (organisations and staff) ---------- */

export type TenantType = "platform" | "company" | "park" | "fleet" | "agency" | "ambulance";
/** Which roles make sense on which kind of organisation. */
export const ROLES_FOR_TYPE: Record<TenantType, Role[]> = {
  platform: ["central_operator", "corridor_admin", "finance"],
  company: ["owner_admin", "control_operator", "park_clerk", "driver"],
  park: ["owner_admin", "control_operator", "park_clerk", "driver", "park_manager"],
  fleet: ["owner_admin", "control_operator", "park_clerk", "driver"],
  agency: ["agency_officer"],
  ambulance: ["ambulance"],
};
/** Roles an operator's own admin may hand out inside their organisation. Drivers are added on the Fleet page (they need PINs). */
export const OWNER_ASSIGNABLE: Role[] = ["owner_admin", "control_operator", "park_clerk", "park_manager"];

export const isSuper = (v: Viewer | null) => !!v?.isSuperAdmin;
/** null = every organisation (super admin); otherwise the organisations this viewer administers. */
export function adminTenantIds(v: Viewer): string[] | null { return v.isSuperAdmin ? null : tenantIdsWith(v, ["owner_admin"]); }
export const canAdminister = (v: Viewer | null) => !!v && (v.isSuperAdmin || tenantIdsWith(v, ["owner_admin"]).length > 0);
export function canAdminTenant(v: Viewer, tenantId: string) { const ids = adminTenantIds(v); return ids === null || ids.includes(tenantId); }

/** May this viewer give `role` on an organisation of `type` with id `tenantId`? */
export function canAssignRole(v: Viewer, tenant: { id: string; type: TenantType }, role: Role): boolean {
  if (!ROLES_FOR_TYPE[tenant.type]?.includes(role)) return false;
  if (v.isSuperAdmin) return true;
  return tenantIdsWith(v, ["owner_admin"]).includes(tenant.id) && OWNER_ASSIGNABLE.includes(role);
}

/** May this viewer manage (reset, suspend) a user with these memberships? Owner admins only when every membership is inside their organisations. */
export function canManageUser(v: Viewer, target: { id: string; isSuperAdmin: boolean; memberships: { tenantId: string }[] }): boolean {
  if (target.id === v.user.id) return false; // use My account for yourself
  if (target.isSuperAdmin) return false;
  if (v.isSuperAdmin) return true;
  const mine = tenantIdsWith(v, ["owner_admin"]);
  return target.memberships.length > 0 && target.memberships.every((m) => mine.includes(m.tenantId));
}

/** Who may draw live advisories and manage landmarks: corridor admins, the central room and the super admin. */
export const canManageAdvisories = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "corridor_admin" || m.role === "central_operator"));
/** Who may see reports: operator admins (own fleet), central and the super admin. */
export const canSeeReports = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "owner_admin" || m.role === "central_operator"));
/** Roles that must use two-step sign-in when the platform requires it. */
export const TWO_FACTOR_ROLES: Role[] = ["owner_admin", "control_operator", "central_operator", "corridor_admin", "agency_officer"];
export const needs2fa = (v: Viewer) => v.isSuperAdmin || v.memberships.some((m) => TWO_FACTOR_ROLES.includes(m.role));

/** Plain role names (shared by server code; the admin UI has its own copy for display). */
export const ROLE_LABEL_PLAIN: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Control operator", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency officer", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park manager", finance: "Finance", ambulance: "Ambulance crew",
};
