"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, type Viewer } from "@/lib/auth";
import { tenantIdsWith } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import type { ActionResult } from "@/components/admin/ActionForm";
import { DELAY_REASONS } from "@/lib/schedules";

const canRun = (v: Viewer | null, tenantId: string) => !!v && (v.isSuperAdmin || tenantIdsWith(v, ["owner_admin", "park_clerk", "control_operator"]).includes(tenantId));

async function openTrip(id: string) {
  const v = await getActiveViewer();
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "Trip not found." } as const;
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, id));
  if (!t || !canRun(v, t.tenantId)) return { error: "Trip not found." } as const;
  if (!["scheduled", "boarding"].includes(t.status)) return { error: "This trip has already left or was cancelled." } as const;
  return { v: v!, t } as const;
}
const reasonOf = (fd: FormData) => {
  const pick = String(fd.get("reason") ?? ""), other = String(fd.get("other") ?? "").trim().slice(0, 120);
  return pick === "Other" ? other || "Other" : DELAY_REASONS.includes(pick) ? pick : other || null;
};

export async function delayTrip(id: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const o = await openTrip(id); if ("error" in o) return { error: o.error };
  const minutes = Number(fd.get("minutes"));
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) return { error: "Pick how long the delay is." };
  const reason = reasonOf(fd); if (!reason) return { error: "Give a reason." };
  const base = Math.max(o.t.scheduledAt.getTime(), Date.now());
  const until = new Date(Math.ceil((base + minutes * 60_000) / 60_000) * 60_000);
  await db.update(schema.trips).set({ delayedUntil: until, delayReason: reason }).where(eq(schema.trips.id, id));
  await audit(o.v.user.id, "trip_delay", "trip", id, `${minutes} min: ${reason}`, await clientIp());
  revalidatePath("/departures");
  return { ok: "Delay posted." };
}

export async function clearDelay(id: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  const o = await openTrip(id); if ("error" in o) return { error: o.error };
  await db.update(schema.trips).set({ delayedUntil: null, delayReason: null }).where(eq(schema.trips.id, id));
  await audit(o.v.user.id, "trip_delay_clear", "trip", id, null, await clientIp());
  revalidatePath("/departures");
  return { ok: "Back on time." };
}

export async function cancelTrip(id: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const o = await openTrip(id); if ("error" in o) return { error: o.error };
  const reason = reasonOf(fd); if (!reason) return { error: "Give a reason." };
  await db.update(schema.trips).set({ status: "cancelled", cancelReason: reason, cancelledAt: new Date() }).where(and(eq(schema.trips.id, id), inArray(schema.trips.status, ["scheduled", "boarding"])));
  await audit(o.v.user.id, "trip_cancel", "trip", id, reason, await clientIp());
  revalidatePath("/departures");
  return { ok: "Trip cancelled." };
}

export async function changeVehicle(id: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const o = await openTrip(id); if ("error" in o) return { error: o.error };
  const vehicleId = String(fd.get("vehicleId") ?? "");
  const [veh] = /^[0-9a-f-]{36}$/.test(vehicleId) ? await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.id, vehicleId), eq(schema.vehicles.tenantId, o.t.tenantId), eq(schema.vehicles.active, true))) : [];
  if (!veh) return { error: "Pick one of this operator's vehicles." };
  if (veh.id === o.t.vehicleId) return { ok: "No change." };
  const busy = await db.select({ id: schema.trips.id }).from(schema.trips).where(and(eq(schema.trips.vehicleId, veh.id), inArray(schema.trips.status, ["boarding", "departed"])));
  if (busy.length) return { error: `${veh.plate} is already boarding or on the road.` };
  await db.update(schema.trips).set({ vehicleId: veh.id }).where(eq(schema.trips.id, id));
  await audit(o.v.user.id, "trip_vehicle_change", "trip", id, veh.plate, await clientIp());
  revalidatePath("/departures");
  return { ok: `Vehicle changed to ${veh.plate}.` };
}
