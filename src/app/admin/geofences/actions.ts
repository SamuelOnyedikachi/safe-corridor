"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { getArea } from "@/lib/areas";
import { actionFor, buildZoneGeom, parseHhmm, zoneGeoJSON, ZONE_KINDS } from "@/lib/geofence/core";
import { canEditZone, canManagePlatformZones, seesAllZones, zoneTenantIds } from "@/lib/geofence/access";
import { invalidateGeofences } from "@/lib/geofence";
import type { LngLat } from "@/lib/geo";

const pt = z.tuple([z.number().finite(), z.number().finite()]);
const Shape = z.discriminatedUnion("shape", [
  z.object({ shape: z.literal("polygon"), ring: z.array(pt).min(3).max(5000) }),
  z.object({ shape: z.literal("circle"), center: pt, radiusM: z.number().finite() }),
  z.object({ shape: z.literal("area"), areaId: z.string().min(1).max(120) }),
]);
const G = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(3).max(80),
  kind: z.enum(ZONE_KINDS),
  action: z.enum(["alarm", "notify"]).optional(),
  tenantId: z.string().uuid().nullable(),
  geometry: Shape,
  alertEnter: z.boolean(), alertExit: z.boolean(),
  dwellMin: z.number().int().min(1).max(1440).nullable(),
  activeFrom: z.string().max(5).optional(), activeTo: z.string().max(5).optional(),
  severity: z.enum(["low", "medium", "high"]),
  appliesTo: z.enum(["all", "operator", "route"]),
  appliesTenantId: z.string().uuid().nullable().optional(),
  appliesRouteId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(500).optional(),
});
export type GeofenceInput = z.infer<typeof G>;

export async function saveGeofence(input: GeofenceInput): Promise<{ error?: string; id?: string }> {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const p = G.safeParse(input);
  if (!p.success) return { error: "Give the zone a name (3–80 characters), a type and a shape." };
  const d = p.data;
  // Owner: platform zones need the central room, a corridor admin or the super admin; operator zones need that operator's admin or control role.
  if (d.tenantId === null ? !canManagePlatformZones(v) : !(seesAllZones(v) || zoneTenantIds(v).includes(d.tenantId))) return { error: "You can't create zones for that organisation." };
  let cur: typeof schema.geofences.$inferSelect | undefined;
  if (d.id) {
    [cur] = await db.select().from(schema.geofences).where(eq(schema.geofences.id, d.id));
    if (!cur) return { error: "Zone not found." };
    if (!canEditZone(v, cur)) return { error: "You can't change this zone." };
  }
  // Geometry: drawn polygon or circle, or a state / senatorial district / LGA from the bundled boundaries.
  let areaRef: string | null = null;
  let built;
  if (d.geometry.shape === "area") {
    const a = getArea(d.geometry.areaId);
    if (!a || a.level === "town") return { error: "Pick a state, senatorial district or LGA." };
    areaRef = a.id;
    built = buildZoneGeom({ shape: "area", ring: a.ring as LngLat[] });
  } else built = buildZoneGeom(d.geometry.shape === "circle" ? { shape: "circle", center: d.geometry.center as LngLat, radiusM: d.geometry.radiusM } : { shape: "polygon", ring: d.geometry.ring as LngLat[] });
  if (!built.ok) return { error: built.error };
  // Who it applies to. An operator zone always covers only that operator; "route" must be one of its routes.
  let appliesTo = d.appliesTo, appliesTenantId: string | null = null, appliesRouteId: string | null = null;
  if (d.tenantId && appliesTo === "operator") appliesTo = "all";
  if (appliesTo === "operator") {
    if (!d.appliesTenantId) return { error: "Pick the operator this zone applies to." };
    const [t] = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.id, d.appliesTenantId));
    if (!t) return { error: "Operator not found." };
    appliesTenantId = t.id;
  }
  if (appliesTo === "route") {
    if (!d.appliesRouteId) return { error: "Pick the route this zone applies to." };
    const [r] = await db.select({ id: schema.routes.id, tenantId: schema.routes.tenantId }).from(schema.routes).where(eq(schema.routes.id, d.appliesRouteId));
    if (!r || (d.tenantId && r.tenantId !== d.tenantId)) return { error: "Route not found for this organisation." };
    appliesRouteId = r.id;
  }
  const from = parseHhmm(d.activeFrom), to = parseHhmm(d.activeTo);
  if ((d.activeFrom && from == null) || (d.activeTo && to == null) || ((from == null) !== (to == null))) return { error: "Active hours need both a start and an end (HH:MM), or leave both blank." };
  if (!d.alertEnter && !d.alertExit && !d.dwellMin) return { error: "Choose at least one alert: on enter, on exit, or after a dwell time." };
  const g = built.geom;
  const values = {
    tenantId: d.tenantId, name: d.name, kind: d.kind, action: actionFor(d.kind, d.action), shape: g.shape, ring: g.ring, centerLon: g.centerLon, centerLat: g.centerLat, radiusM: g.radiusM,
    areaRef, bbox: g.bbox, geojson: zoneGeoJSON(g.ring), alertEnter: d.alertEnter, alertExit: d.alertExit, dwellMin: d.dwellMin, activeFromMin: from, activeToMin: to,
    severity: d.severity, appliesTo, appliesTenantId, appliesRouteId, notes: d.notes || null, updatedBy: v.user.id, updatedAt: new Date(),
  };
  let id = d.id;
  if (id) await db.update(schema.geofences).set(values).where(eq(schema.geofences.id, id));
  else [{ id }] = await db.insert(schema.geofences).values({ ...values, createdBy: v.user.id }).returning({ id: schema.geofences.id });
  await audit(v.user.id, d.id ? "geofence_update" : "geofence_create", "geofence", id!, `${d.kind} · ${g.shape}`, await clientIp());
  invalidateGeofences();
  revalidatePath("/admin/geofences");
  return { id };
}

export async function toggleGeofence(id: string, active: boolean): Promise<{ error?: string }> {
  const v = await getActiveViewer();
  const [cur] = await db.select().from(schema.geofences).where(eq(schema.geofences.id, id));
  if (!v || !cur || !canEditZone(v, cur)) return { error: "You can't change this zone." };
  await db.update(schema.geofences).set({ active, updatedBy: v.user.id, updatedAt: new Date() }).where(and(eq(schema.geofences.id, id)));
  // A disabled zone forgets who is inside, so re-enabling it starts clean (no stale exit events).
  if (!active) await db.delete(schema.zoneState).where(eq(schema.zoneState.zoneKey, `g:${id}`));
  await audit(v.user.id, active ? "geofence_enable" : "geofence_disable", "geofence", id, null, await clientIp());
  invalidateGeofences();
  revalidatePath("/admin/geofences"); revalidatePath(`/admin/geofences/${id}`);
  return {};
}
