"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, type Viewer } from "@/lib/auth";
import { tenantIdsWith } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { clearUnstartedTrips, generateScheduledTrips, lagosDate, normDays, validDate, validTime } from "@/lib/schedules";
import type { ActionResult } from "@/components/admin/ActionForm";

const canSchedule = (v: Viewer | null, tenantId: string) => !!v && (v.isSuperAdmin || tenantIdsWith(v, ["owner_admin", "park_clerk"]).includes(tenantId));

async function read(fd: FormData) {
  const routeId = String(fd.get("routeId") ?? ""), vehicleId = String(fd.get("vehicleId") ?? "");
  const driverUserId = String(fd.get("driverUserId") ?? "") || null, parkId = String(fd.get("parkId") ?? "") || null;
  const departTime = String(fd.get("departTime") ?? "").trim(), days = normDays(fd.getAll("days").map(String));
  const validFrom = String(fd.get("validFrom") ?? "").trim() || lagosDate(new Date()), validTo = String(fd.get("validTo") ?? "").trim() || null;
  const notes = String(fd.get("notes") ?? "").trim().slice(0, 200) || null;
  const uuid = /^[0-9a-f-]{36}$/;
  if (!uuid.test(routeId) || !uuid.test(vehicleId)) return { error: "Pick a route and a vehicle." } as const;
  if (!validTime(departTime)) return { error: "Departure time must be HH:MM, e.g. 06:30." } as const;
  if (!days) return { error: "Tick at least one day." } as const;
  if (!validDate(validFrom) || (validTo && !validDate(validTo))) return { error: "Dates must be YYYY-MM-DD." } as const;
  if (validTo && validTo < validFrom) return { error: "The end date is before the start date." } as const;
  const [route] = await db.select().from(schema.routes).where(eq(schema.routes.id, routeId));
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, vehicleId));
  if (!route || !veh || route.tenantId !== veh.tenantId) return { error: "The route and the vehicle must belong to the same operator." } as const;
  if (!route.active || !veh.active) return { error: "That route or vehicle has been retired." } as const;
  if (parkId) { const [p] = await db.select().from(schema.parks).where(and(eq(schema.parks.id, parkId), eq(schema.parks.tenantId, route.tenantId))); if (!p) return { error: "That park is not this operator's." } as const; }
  if (driverUserId) { const [d] = await db.select().from(schema.drivers).where(and(eq(schema.drivers.userId, driverUserId), eq(schema.drivers.tenantId, route.tenantId))); if (!d) return { error: "That driver does not work for this operator." } as const; }
  return { data: { tenantId: route.tenantId, routeId, vehicleId, driverUserId, parkId, departTime, days, validFrom, validTo, notes }, route } as const;
}

export async function createSchedule(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  const r = await read(fd); if ("error" in r) return { error: r.error };
  if (!canSchedule(v, r.data.tenantId)) return { error: "You cannot schedule trips for this operator." };
  const [s] = await db.insert(schema.schedules).values({ ...r.data, createdBy: v!.user.id }).returning({ id: schema.schedules.id });
  const n = await generateScheduledTrips(new Date(), 1, [s.id]);
  await audit(v!.user.id, "schedule_create", "schedule", s.id, `${r.route.name} ${r.data.departTime} days ${r.data.days}`, await clientIp());
  revalidatePath("/admin/schedules"); revalidatePath("/departures");
  return { ok: `Schedule saved. ${n ? `${n} trip${n === 1 ? "" : "s"} added to the departures board.` : "Its first trip will appear on the departures board the day before it runs."}`, at: Date.now() };
}

export async function updateSchedule(id: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  const [cur] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, id));
  if (!cur || !canSchedule(v, cur.tenantId)) return { error: "Schedule not found." };
  const r = await read(fd); if ("error" in r) return { error: r.error };
  if (r.data.tenantId !== cur.tenantId) return { error: "A schedule cannot move to another operator." };
  await db.update(schema.schedules).set({ ...r.data, updatedAt: new Date() }).where(eq(schema.schedules.id, id));
  const removed = await clearUnstartedTrips(id);
  const n = await generateScheduledTrips(new Date(), 1, [id]);
  await audit(v!.user.id, "schedule_update", "schedule", id, `${r.data.departTime} days ${r.data.days}; replaced ${removed} unstarted trips, created ${n}`, await clientIp());
  revalidatePath("/admin/schedules"); revalidatePath("/departures");
  return { ok: "Saved. Upcoming trips without passengers were updated.", at: Date.now() };
}

export async function setScheduleActive(id: string, active: boolean, _: ActionResult, __: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  const [cur] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, id));
  if (!cur || !canSchedule(v, cur.tenantId)) return { error: "Schedule not found." };
  await db.update(schema.schedules).set({ active, updatedAt: new Date() }).where(eq(schema.schedules.id, id));
  const removed = active ? 0 : await clearUnstartedTrips(id);
  const n = active ? await generateScheduledTrips(new Date(), 1, [id]) : 0;
  await audit(v!.user.id, active ? "schedule_resume" : "schedule_pause", "schedule", id, active ? `created ${n} trips` : `removed ${removed} unstarted trips`, await clientIp());
  revalidatePath("/admin/schedules"); revalidatePath("/departures");
  return { ok: active ? "Resumed." : `Paused.${removed ? ` ${removed} upcoming trip${removed === 1 ? "" : "s"} without passengers removed.` : ""}` };
}
