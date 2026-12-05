/**
 * Government trips: convoys. A convoy is several vehicles of one government group travelling together; each vehicle runs
 * an ordinary trip (convoy_id set), so tracking, alarms, the control room, geofences and zone history work unchanged.
 * Managed by the group's own staff (owner_admin = convoy admin, control_operator = convoy desk); the super admin and the
 * central 24/7 room can see every convoy. Convoy vehicles are never shown on the public map.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { isCentral, tenantIdsWith } from "./permissions";
import { tripCode } from "./codes";

export const CONVOY_STATUS = ["planned", "moving", "arrived", "cancelled"] as const;
export type ConvoyStatus = (typeof CONVOY_STATUS)[number];
export const CONVOY_STATUS_LABEL: Record<ConvoyStatus, string> = { planned: "Planned", moving: "On the move", arrived: "Arrived", cancelled: "Cancelled" };

/** Government groups this viewer may manage convoys for (super admin: all). */
export async function convoyGroups(v: Viewer, manage = true) {
  const rows = await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants)
    .where(and(eq(schema.tenants.groupKind, "government"), eq(schema.tenants.status, "active"))).orderBy(schema.tenants.name);
  if (v.isSuperAdmin || (!manage && isCentral(v))) return rows;
  const mine = new Set(tenantIdsWith(v, ["owner_admin", "control_operator"]));
  return rows.filter((r) => mine.has(r.id));
}
export const canManageConvoy = (v: Viewer, tenantId: string) => v.isSuperAdmin || tenantIdsWith(v, ["owner_admin", "control_operator"]).includes(tenantId);

/** Next convoy code, e.g. CV-7K2Q. */
async function convoyCode() {
  for (;;) { const c = tripCode().replace(/^SC-/, "CV-"); if (!(await db.select({ id: schema.convoys.id }).from(schema.convoys).where(eq(schema.convoys.code, c))).length) return c; }
}
async function freshTripCode() {
  for (;;) { const c = tripCode(); if (!(await db.select({ id: schema.trips.id }).from(schema.trips).where(eq(schema.trips.code, c))).length) return c; }
}

export type NewConvoy = { tenantId: string; name: string; routeId: string; vehicleIds: string[]; scheduledAt: Date; notes?: string | null; seedKey?: string | null; drivers?: Record<string, string | null> };
export async function createConvoy(c: NewConvoy, userId: string | null): Promise<{ id: string; code: string } | { error: string }> {
  if (!c.vehicleIds.length) return { error: "Pick at least one vehicle." };
  const [route] = await db.select().from(schema.routes).where(and(eq(schema.routes.id, c.routeId), eq(schema.routes.tenantId, c.tenantId)));
  if (!route) return { error: "Pick one of this group's routes." };
  const vehicles = await db.select().from(schema.vehicles).where(and(inArray(schema.vehicles.id, c.vehicleIds), eq(schema.vehicles.tenantId, c.tenantId), eq(schema.vehicles.active, true)));
  if (vehicles.length !== new Set(c.vehicleIds).size) return { error: "Some vehicles do not belong to this group." };
  const busy = await db.select({ plate: schema.vehicles.plate }).from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(inArray(schema.trips.vehicleId, c.vehicleIds), inArray(schema.trips.status, ["boarding", "departed"])));
  if (busy.length) return { error: `Already on the road: ${busy.map((b) => b.plate).join(", ")}.` };
  const code = await convoyCode();
  const [cv] = await db.insert(schema.convoys).values({ tenantId: c.tenantId, code, name: c.name, routeId: route.id, scheduledAt: c.scheduledAt, notes: c.notes ?? null, createdBy: userId, seedKey: c.seedKey ?? null }).returning();
  for (const veh of vehicles) {
    await db.insert(schema.trips).values({ tenantId: c.tenantId, vehicleId: veh.id, routeId: route.id, code: await freshTripCode(), status: "scheduled", scheduledAt: c.scheduledAt, convoyId: cv.id, driverUserId: c.drivers?.[veh.id] ?? null });
  }
  return { id: cv.id, code };
}

/** planned → moving (every trip departs), moving → arrived, or cancel. */
export async function setConvoyStatus(id: string, to: "moving" | "arrived" | "cancelled", now = new Date()) {
  const [cv] = await db.select().from(schema.convoys).where(eq(schema.convoys.id, id));
  if (!cv) return { error: "Convoy not found." };
  const ok = (cv.status === "planned" && (to === "moving" || to === "cancelled")) || (cv.status === "moving" && (to === "arrived" || to === "cancelled"));
  if (!ok) return { error: `A convoy that is ${CONVOY_STATUS_LABEL[cv.status as ConvoyStatus].toLowerCase()} cannot be ${to === "moving" ? "started" : to}.` };
  if (to === "moving") {
    const leaving = await db.update(schema.trips).set({ status: "departed", departedAt: now, departedBy: "convoy" }).where(and(eq(schema.trips.convoyId, id), inArray(schema.trips.status, ["scheduled", "boarding"]))).returning({ id: schema.trips.id });
    const { closeManifest } = await import("./manifest");
    for (const t of leaving) await closeManifest(t.id, null).catch((e) => console.error("[convoy] close manifest", t.id, e));
    await db.update(schema.convoys).set({ status: "moving", departedAt: now, updatedAt: now }).where(eq(schema.convoys.id, id));
  } else if (to === "arrived") {
    await db.update(schema.trips).set({ status: "arrived", arrivedAt: now, arrivedBy: "convoy" }).where(and(eq(schema.trips.convoyId, id), eq(schema.trips.status, "departed")));
    await db.update(schema.convoys).set({ status: "arrived", arrivedAt: now, updatedAt: now }).where(eq(schema.convoys.id, id));
  } else {
    await db.update(schema.trips).set({ status: "cancelled", cancelledAt: now, cancelReason: "Convoy cancelled" }).where(and(eq(schema.trips.convoyId, id), inArray(schema.trips.status, ["scheduled", "boarding", "departed"])));
    await db.update(schema.convoys).set({ status: "cancelled", updatedAt: now }).where(eq(schema.convoys.id, id));
  }
  const { publishLive } = await import("./bus");
  await publishLive("trip", { convoyId: id }).catch(() => {});
  return { ok: true as const, tenantId: cv.tenantId };
}

/** Convoys with their vehicles for the given groups (newest first). */
export async function listConvoys(tenantIds: string[]) {
  if (!tenantIds.length) return [];
  const cvs = await db.select({ c: schema.convoys, group: schema.tenants.name, route: schema.routes.name }).from(schema.convoys)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.convoys.tenantId)).leftJoin(schema.routes, eq(schema.routes.id, schema.convoys.routeId))
    .where(inArray(schema.convoys.tenantId, tenantIds)).orderBy(sql`case ${schema.convoys.status} when 'moving' then 0 when 'planned' then 1 else 2 end`, sql`${schema.convoys.scheduledAt} desc`).limit(100);
  const trips = cvs.length ? await db.select({ id: schema.trips.id, code: schema.trips.code, status: schema.trips.status, convoyId: schema.trips.convoyId, plate: schema.vehicles.plate, lastFixAt: schema.trips.lastFixAt, driver: schema.users.displayName })
    .from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId))
    .where(inArray(schema.trips.convoyId, cvs.map((x) => x.c.id))) : [];
  const open = trips.length ? await db.select({ tripId: schema.incidents.tripId, n: sql<number>`count(*)::int` }).from(schema.incidents)
    .where(and(inArray(schema.incidents.tripId, trips.map((t) => t.id)), inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]))).groupBy(schema.incidents.tripId) : [];
  const alarms = new Map(open.map((o) => [o.tripId, o.n]));
  return cvs.map(({ c, group, route }) => ({ ...c, group, route, vehicles: trips.filter((t) => t.convoyId === c.id).map((t) => ({ ...t, alarms: alarms.get(t.id) ?? 0 })) }));
}
