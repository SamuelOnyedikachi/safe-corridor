/**
 * Who may see and change geofence zones and their history. Same tenant scoping as the rest of the staff UI:
 *  - platform zones (tenant_id null): super admin, central room and corridor admins manage them; every staff member with a
 *    control-room or fleet role sees them;
 *  - an operator's own zones: its owner admins and control operators (and the super admin / central room);
 *  - zone history follows the vehicle: operators see their own vehicles' events, the central room and super admin see all,
 *    corridor admins see events on platform zones.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Viewer } from "@/lib/auth";
import { isCentral, isCorridorAdmin, tenantIdsWith } from "@/lib/permissions";

export const ZONE_TENANT_ROLES = ["owner_admin", "control_operator"] as const;
export const canManagePlatformZones = (v: Viewer | null) => !!v && (v.isSuperAdmin || isCentral(v) || isCorridorAdmin(v));
export const zoneTenantIds = (v: Viewer) => tenantIdsWith(v, [...ZONE_TENANT_ROLES]);
/** Opens the Geofences page: anyone who can manage at least one kind of zone. */
export const canManageGeofences = (v: Viewer | null) => !!v && (canManagePlatformZones(v) || zoneTenantIds(v).length > 0);
/** Sees every zone (all organisations). */
export const seesAllZones = (v: Viewer) => v.isSuperAdmin || isCentral(v);

export function canEditZone(v: Viewer, z: { tenantId: string | null }) {
  if (seesAllZones(v)) return true;
  return z.tenantId ? zoneTenantIds(v).includes(z.tenantId) : isCorridorAdmin(v);
}
export function canSeeZone(v: Viewer, z: { tenantId: string | null }) {
  if (seesAllZones(v)) return true;
  if (!z.tenantId) return canManageGeofences(v) || tenantIdsWith(v, ["park_clerk", "agency_officer", "park_manager"]).length > 0;
  return tenantIdsWith(v, ["owner_admin", "control_operator", "park_clerk"]).includes(z.tenantId);
}
/** SQL filter on a geofences alias `g` for the zones this viewer may see. */
export function zoneWhere(v: Viewer, alias = "g"): SQL {
  if (seesAllZones(v)) return sql`true`;
  const ids = tenantIdsWith(v, ["owner_admin", "control_operator", "park_clerk"]);
  const t = sql.raw(`${alias}.tenant_id`);
  const own = ids.length ? sql`${t} in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql`false`;
  return sql`(${t} is null or ${own})`;
}
/** SQL filter on a zone_events alias `e` for the history rows this viewer may see. */
export function zoneEventWhere(v: Viewer, alias = "e"): SQL {
  if (seesAllZones(v)) return sql`true`;
  const ids = tenantIdsWith(v, ["owner_admin", "control_operator", "park_clerk"]);
  const t = sql.raw(`${alias}.tenant_id`);
  const ors: SQL[] = [];
  if (ids.length) ors.push(sql`${t} in (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`);
  if (isCorridorAdmin(v)) ors.push(sql`exists (select 1 from geofences gx where gx.id = ${sql.raw(`${alias}.geofence_id`)} and gx.tenant_id is null)`);
  return ors.length ? sql`(${sql.join(ors, sql` or `)})` : sql`false`;
}
/** Opens zone history at all: anyone with an operator, clerk, central, corridor-admin or super-admin view. */
export const canSeeZoneHistory = (v: Viewer) => seesAllZones(v) || isCorridorAdmin(v) || tenantIdsWith(v, ["owner_admin", "control_operator", "park_clerk"]).length > 0;
