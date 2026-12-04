"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canManageParks, isSuper, isCentral, tenantIdsWith } from "@/lib/permissions";
import { parkFromInput } from "@/lib/parks";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import type { ActionResult } from "@/components/admin/ActionForm";

function fdRec(fd: FormData) {
  const o: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") o[k] = v;
  o.facilities = fd.getAll("facilities").map(String).join(",");
  return o;
}

export async function savePark(id: string | null, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v || !canManageParks(v)) return { error: "Not allowed." };
  const parsed = parkFromInput(fdRec(fd));
  if (parsed.error || !parsed.data) return { error: parsed.error ?? "Check the park fields." };
  const op = String(fd.get("tenantId") ?? "").trim();
  let tenantId: string | null = null;
  if (op) {
    if (!(isSuper(v) || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).includes(op))) return { error: "Not allowed for that operator." };
    tenantId = op;
  } else if (!(isSuper(v) || isCentral(v))) return { error: "Operator parks need an operator. Platform-wide parks are added by the platform admin." };
  const authRaw = String(fd.get("authorityTenantId") ?? "");
  let authorityTenantId: string | null | undefined = undefined;
  if (isSuper(v) || isCentral(v)) {
    if (authRaw) {
      const [a] = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.id, authRaw));
      if (!a) return { error: "Unknown park authority." };
      authorityTenantId = a.id;
    } else if (fd.has("authorityTenantId")) authorityTenantId = null;
  }
  try {
    if (id) {
      const [cur] = await db.select().from(schema.parks).where(eq(schema.parks.id, id));
      if (!cur) return { error: "Not found." };
      if (cur.tenantId && !(isSuper(v) || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).includes(cur.tenantId))) return { error: "Not allowed." };
      await db.update(schema.parks).set({ ...parsed.data, tenantId: tenantId ?? cur.tenantId, ...(authorityTenantId !== undefined ? { authorityTenantId } : {}), updatedAt: new Date() }).where(eq(schema.parks.id, id));
      await audit(v.user.id, "park_update", "park", id, parsed.data.name, await clientIp());
    } else {
      const [row] = await db.insert(schema.parks).values({ ...parsed.data, tenantId, authorityTenantId: authorityTenantId ?? null }).returning();
      await audit(v.user.id, "park_create", "park", row.id, parsed.data.name, await clientIp());
    }
  } catch {
    return { error: "A park with that name already exists in this list." };
  }
  revalidatePath("/admin/parks"); revalidatePath("/console");
  return { ok: id ? "Park saved." : "Park added.", at: Date.now() };
}

export async function setParkActiveAdmin(id: string, active: boolean): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v || !canManageParks(v)) return { error: "Not allowed." };
  const [cur] = await db.select().from(schema.parks).where(eq(schema.parks.id, id));
  if (!cur) return { error: "Not found." };
  if (cur.tenantId && !(isSuper(v) || isCentral(v) || tenantIdsWith(v, ["owner_admin"]).includes(cur.tenantId))) return { error: "Not allowed." };
  await db.update(schema.parks).set({ active, updatedAt: new Date() }).where(eq(schema.parks.id, id));
  await audit(v.user.id, active ? "park_restore" : "park_retire", "park", id, cur.name, await clientIp());
  revalidatePath("/admin/parks");
  return { ok: active ? "Park restored." : "Park closed." };
}
