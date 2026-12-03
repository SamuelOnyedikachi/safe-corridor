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
export const isStaff = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role !== "driver"));

/** Who may open full passenger details for a trip. Central needs an active incident; agencies need a grant. */
export function canViewManifest(v: Viewer | null, trip: { tenantId: string }, ctx: { activeIncident: boolean; agencyGranted: boolean }) {
  if (!v) return false;
  if (v.isSuperAdmin) return ctx.activeIncident; // break-glass only during an incident
  if (v.memberships.some((m) => ["owner_admin", "control_operator", "park_clerk"].includes(m.role) && m.tenantId === trip.tenantId)) return true;
  if (isCentral(v) && ctx.activeIncident) return true;
  if (v.memberships.some((m) => m.role === "agency_officer") && ctx.agencyGranted) return true;
  return false;
}

export function homeFor(v: Viewer): string {
  const roles = new Set(v.memberships.map((m) => m.role));
  if (v.isSuperAdmin || roles.has("central_operator") || roles.has("owner_admin")) return "/dashboard";
  if (roles.has("control_operator") || roles.has("agency_officer")) return "/control";
  if (roles.has("park_clerk")) return "/park";
  if (roles.has("driver")) return "/driver";
  if (roles.has("corridor_admin")) return "/admin/corridors";
  return "/";
}

/** Ops dashboard: super admin, central room, operator admins. Control operators keep /control as their landing page. */
export const canSeeDashboard = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => m.role === "central_operator" || m.role === "owner_admin"));
export const canManageParks = (v: Viewer | null) => !!v && (v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).length > 0);
export const canImport = canManageParks;
export const canSeeDirectory = (v: Viewer | null) => !!v && (v.isSuperAdmin || v.memberships.some((m) => ["central_operator", "owner_admin", "control_operator", "park_clerk", "agency_officer"].includes(m.role)));

/* ---------- Admin scoping (organisations and staff) ---------- */

export type TenantType = "platform" | "company" | "park" | "fleet" | "agency";
/** Which roles make sense on which kind of organisation. */
export const ROLES_FOR_TYPE: Record<TenantType, Role[]> = {
  platform: ["central_operator", "corridor_admin"],
  company: ["owner_admin", "control_operator", "park_clerk", "driver"],
  park: ["owner_admin", "control_operator", "park_clerk", "driver"],
  fleet: ["owner_admin", "control_operator", "park_clerk", "driver"],
  agency: ["agency_officer"],
};
/** Roles an operator's own admin may hand out inside their organisation. Drivers are added on the Fleet page (they need PINs). */
export const OWNER_ASSIGNABLE: Role[] = ["owner_admin", "control_operator", "park_clerk"];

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
