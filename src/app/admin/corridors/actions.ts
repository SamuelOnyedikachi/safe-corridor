"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp } from "@/lib/auth";
import { canManageAdvisories, isCorridorAdmin } from "@/lib/permissions";
import { cleanShapes, describeArea, shapePoints } from "@/lib/advisories";
import { audit } from "@/lib/audit";

const C = z.object({
  id: z.string().uuid().optional(), name: z.string().trim().min(3).max(80), severity: z.enum(["low", "medium", "high"]),
  polygon: z.array(z.tuple([z.number().min(2).max(15.5), z.number().min(3.5).max(14.5)])).min(3).max(1500),
  signalLossMin: z.number().int().min(3).max(120), longStopMin: z.number().int().min(3).max(180),
  activeFromHour: z.number().int().min(0).max(23).nullable(), activeToHour: z.number().int().min(0).max(23).nullable(), notes: z.string().max(500).optional(),
});

export async function saveCorridor(input: z.infer<typeof C>): Promise<{ error?: string; id?: string }> {
  const v = await getActiveViewer();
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
  const v = await getActiveViewer();
  if (!isCorridorAdmin(v)) throw new Error("Forbidden");
  await db.update(schema.riskCorridors).set({ active, updatedBy: v!.user.id, updatedAt: new Date() }).where(eq(schema.riskCorridors.id, id));
  await audit(v!.user.id, active ? "corridor_enable" : "corridor_disable", "corridor", id, null, await clientIp());
  revalidatePath("/admin/corridors");
}

// ---- Live advisories -------------------------------------------------------------------------
const A = z.object({
  id: z.string().uuid().optional(), kind: z.enum(["roadblock", "flood", "closure", "construction", "security", "other"]),
  title: z.string().trim().min(3).max(100), details: z.string().trim().max(1000).optional(), severity: z.enum(["low", "medium", "high"]),
  isPublic: z.boolean(), expiresInHours: z.number().int().min(1).max(24 * 30).nullable(), shapes: z.unknown(),
});

export async function saveAdvisory(input: z.infer<typeof A>): Promise<{ error?: string; id?: string }> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Only corridor admins and the central control room can post advisories." };
  const p = A.safeParse(input);
  if (!p.success) return { error: "Pick a type and give the advisory a title (3–100 characters)." };
  const shapes = cleanShapes(p.data.shapes);
  if (!shapes) return { error: "Draw at least one line, shape or marker inside Nigeria for this advisory." };
  const { center, area } = describeArea(shapePoints(shapes));
  const data = {
    kind: p.data.kind, title: p.data.title, details: p.data.details || null, severity: p.data.severity, isPublic: p.data.isPublic, shapes,
    centerLon: center[0], centerLat: center[1], area, expiresAt: p.data.expiresInHours ? new Date(Date.now() + p.data.expiresInHours * 3_600_000) : null, updatedBy: v!.user.id, updatedAt: new Date(),
  };
  let id = p.data.id;
  if (id) {
    const r = await db.update(schema.advisories).set(data).where(eq(schema.advisories.id, id)).returning({ id: schema.advisories.id });
    if (!r.length) return { error: "Advisory not found." };
  } else {
    [{ id }] = await db.insert(schema.advisories).values({ ...data, createdBy: v!.user.id }).returning({ id: schema.advisories.id });
  }
  await audit(v!.user.id, p.data.id ? "advisory_update" : "advisory_create", "advisory", id!, `${data.kind}: ${data.title}${data.isPublic ? " (public)" : " (staff only)"}`, await clientIp());
  revalidatePath("/admin/corridors");
  return { id };
}

export async function endAdvisory(id: string): Promise<{ error?: string }> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Forbidden" };
  if (!z.string().uuid().safeParse(id).success) return { error: "Not found" };
  await db.update(schema.advisories).set({ active: false, updatedBy: v!.user.id, updatedAt: new Date() }).where(eq(schema.advisories.id, id));
  await audit(v!.user.id, "advisory_end", "advisory", id, null, await clientIp());
  revalidatePath("/admin/corridors");
  return {};
}
