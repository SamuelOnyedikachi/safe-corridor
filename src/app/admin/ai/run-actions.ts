"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import type { ActionResult } from "@/components/admin/ActionForm";

/** Super admin: embed new or changed parks, operators, vehicles and routes now (the worker also does this every few minutes). */
export async function runEmbeddingsAction(_: ActionResult): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v?.isSuperAdmin) return { error: "Only the super admin can do this." };
  const { syncEmbeddings } = await import("@/lib/ai/embeddings");
  const r = await syncEmbeddings(undefined, 2000);
  await audit(v.user.id, "ai_embed_run", "platform", "ai", `${r.written} written`, await clientIp());
  revalidatePath("/admin/ai");
  return r.failed ? { error: `Embedding failed after ${r.written} rows. Check the provider and try again.` } : { ok: `${r.written} embedded, ${r.skipped} unchanged.` };
}
