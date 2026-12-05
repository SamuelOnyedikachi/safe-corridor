"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canManageConvoy, createConvoy, setConvoyStatus } from "@/lib/convoys";
import { lagosDateTime } from "@/lib/schedules";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import type { ActionResult } from "@/components/admin/ActionForm";

const UUID = /^[0-9a-f-]{36}$/i;

export async function newConvoy(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in first." };
  const tenantId = String(fd.get("tenantId") ?? "");
  if (!UUID.test(tenantId) || !canManageConvoy(v, tenantId)) return { error: "You cannot plan convoys for this group." };
  const name = String(fd.get("name") ?? "").trim();
  if (name.length < 3 || name.length > 80) return { error: "Give the convoy a name (3–80 characters)." };
  const date = String(fd.get("date") ?? ""), time = String(fd.get("time") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return { error: "Pick the departure date and time (WAT)." };
  const vehicleIds = fd.getAll("vehicleId").map(String).filter((x) => UUID.test(x));
  const r = await createConvoy({ tenantId, name, routeId: String(fd.get("routeId") ?? ""), vehicleIds, scheduledAt: lagosDateTime(date, time), notes: String(fd.get("notes") ?? "").trim().slice(0, 300) || null }, v.user.id);
  if ("error" in r) return { error: r.error };
  await audit(v.user.id, "convoy_create", "convoy", r.id, `${r.code}: ${name} (${vehicleIds.length} vehicles)`, await clientIp());
  revalidatePath("/control/convoys");
  return { ok: `Convoy ${r.code} planned with ${vehicleIds.length} vehicle${vehicleIds.length === 1 ? "" : "s"}.` };
}

export async function convoyStatus(id: string, to: "moving" | "arrived" | "cancelled", _: ActionResult, fd: FormData): Promise<ActionResult> {
  void fd;
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in first." };
  const [cv] = UUID.test(id) ? await db.select({ tenantId: schema.convoys.tenantId, code: schema.convoys.code }).from(schema.convoys).where(eq(schema.convoys.id, id)) : [];
  if (!cv || !canManageConvoy(v, cv.tenantId)) return { error: "You cannot change this convoy." };
  const r = await setConvoyStatus(id, to);
  if ("error" in r) return { error: r.error };
  await audit(v.user.id, `convoy_${to}`, "convoy", id, cv.code, await clientIp());
  revalidatePath("/control/convoys");
  return { ok: to === "moving" ? "Convoy on the move: every vehicle departed." : to === "arrived" ? "Convoy arrived." : "Convoy cancelled." };
}
