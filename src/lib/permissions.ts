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
  if (v.isSuperAdmin || roles.has("central_operator") || roles.has("control_operator")) return "/control";
  if (roles.has("agency_officer")) return "/control";
  if (roles.has("owner_admin")) return "/console";
  if (roles.has("park_clerk")) return "/park";
  if (roles.has("driver")) return "/driver";
  if (roles.has("corridor_admin")) return "/admin/corridors";
  return "/";
}
