"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { runSettlement } from "@/lib/settlement";
import { isFinance } from "@/lib/permissions";

export async function runSettlementAction(_: { error?: string; ok?: string }, fd: FormData): Promise<{ error?: string; ok?: string }> {
  const v = await getActiveViewer();
  if (!v || !(v.isSuperAdmin || isFinance(v))) return { error: "Only finance or the super admin can run a settlement." };
  const day = String(fd.get("day") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "Pick a service day." };
  const r = await runSettlement(day, v.user.id);
  revalidatePath("/finance");
  return { ok: r.length ? `Settled ${r.length} operator(s) for ${day}.` : `Nothing pending for ${day}.` };
}
