"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getViewer, clientIp } from "@/lib/auth";
import { isCorridorAdmin } from "@/lib/permissions";
import { audit } from "@/lib/audit";

const C = z.object({
  id: z.string().uuid().optional(), name: z.string().trim().min(3).max(80), severity: z.enum(["low", "medium", "high"]),
  polygon: z.array(z.tuple([z.number().min(2).max(15.5), z.number().min(3.5).max(14.5)])).min(3).max(200),
  signalLossMin: z.number().int().min(3).max(120), longStopMin: z.number().int().min(3).max(180),
  activeFromHour: z.number().int().min(0).max(23).nullable(), activeToHour: z.number().int().min(0).max(23).nullable(), notes: z.string().max(500).optional(),
});

export async function saveCorridor(input: z.infer<typeof C>): Promise<{ error?: string; id?: string }> {
  const v = await getViewer();
  if (!isCorridorAdmin(v)) return { error: "Only corridor admins can change risk corridors." };
  const p = C.safeParse(input);
  if (!p.success) return { error: "Name and at least 3 points inside Nigeria are required." };
  const { id, ...data } = p.data;
  let saved;
  if (id) {
    const [cur] = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.id, id));
    if (!cur) return { error: "Not found" };
    [saved] = await db.update(schema.riskCorridors).set({ ...data, version: cur.version + 1, updatedBy: v!.user.id, updatedAt: new Date() }).where(eq(schema.riskCorridors.id, id)).returning();
  } else {
    [saved] = await db.insert(schema.riskCorridors).values({ ...data, updatedBy: v!.user.id }).returning();
  }
  await db.insert(schema.corridorVersions).values({ corridorId: saved.id, version: saved.version, snapshot: saved, changedBy: v!.user.id });
  await audit(v!.user.id, id ? "corridor_update" : "corridor_create", "corridor", saved.id, `v${saved.version}`, await clientIp());
  revalidatePath("/admin/corridors");
  return { id: saved.id };
}

export async function toggleCorridor(id: string, active: boolean) {
  const v = await getViewer();
  if (!isCorridorAdmin(v)) throw new Error("Forbidden");
  await db.update(schema.riskCorridors).set({ active, updatedBy: v!.user.id, updatedAt: new Date() }).where(eq(schema.riskCorridors.id, id));
  await audit(v!.user.id, active ? "corridor_enable" : "corridor_disable", "corridor", id, null, await clientIp());
  revalidatePath("/admin/corridors");
}
