import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { unrecordedCashSummary } from "./cashDesk";

export function pilotStatus(t: { pilotMaxVehicles: number | null; pilotEndsAt: Date | null; name: string }) {
  if (t.pilotMaxVehicles == null && !t.pilotEndsAt) return { active: false as const };
  const ended = t.pilotEndsAt ? t.pilotEndsAt.getTime() < Date.now() : false;
  return { active: !ended, ended, maxVehicles: t.pilotMaxVehicles, endsAt: t.pilotEndsAt, name: t.name };
}

export async function setPilot(tenantId: string, maxVehicles: number | null, endsAt: Date | null) {
  await db.update(schema.tenants).set({ pilotMaxVehicles: maxVehicles, pilotEndsAt: endsAt, updatedAt: new Date() }).where(eq(schema.tenants.id, tenantId));
}

export async function operatorPilotView(tenantId: string) {
  const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
  if (!t) return null;
  const [veh] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.vehicles).where(eq(schema.vehicles.tenantId, tenantId));
  const cash = await unrecordedCashSummary(tenantId, 30);
  return { tenant: t, pilot: pilotStatus(t), vehicles: veh?.n ?? 0, cash };
}
