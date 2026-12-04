"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { setCheck, setProviderStatus, verifyProvider } from "@/lib/ambulance";
import { AMBULANCE_STEPS, invalidateSettings, parseAmbulanceVerification, type AmbulanceStep } from "@/lib/settings";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import type { ActionResult } from "@/components/admin/ActionForm";

async function sa() { const v = await getActiveViewer(); return v?.isSuperAdmin ? v : null; }
const done = (r: { error?: string; ok?: string }): ActionResult => { revalidatePath("/admin/ambulances"); return { error: r.error, ok: r.ok, at: Date.now() }; };

export async function toggleCheck(id: string, step: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await sa(); if (!v) return { error: "Super admin only." };
  if (!(AMBULANCE_STEPS as readonly string[]).includes(step)) return { error: "Unknown check." };
  return done(await setCheck(v, id, step as AmbulanceStep, fd.get("done") === "on", String(fd.get("note") ?? "")));
}
export async function verify(id: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  const v = await sa(); if (!v) return { error: "Super admin only." };
  const r = await verifyProvider(v, id);
  revalidatePath("/admin/ambulances");
  if ("error" in r) return { error: r.error };
  return r.password ? { ok: r.ok, secret: `@${r.username}  ${r.password}`, secretLabel: "Crew login and temporary password (shown once)." } : { ok: r.ok };
}
export async function changeStatus(id: string, status: "rejected" | "suspended" | "pending", _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await sa(); if (!v) return { error: "Super admin only." };
  return done(await setProviderStatus(v, id, status, String(fd.get("reason") ?? "").trim() || null));
}
export async function saveAmbulanceVerification(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await sa(); if (!v) return { error: "Super admin only." };
  const value = parseAmbulanceVerification(Object.fromEntries(AMBULANCE_STEPS.map((k) => [k, String(fd.get(k) ?? "")])));
  await db.insert(schema.platformSettings).values({ key: "ambulanceVerification", value, updatedBy: v.user.id }).onConflictDoUpdate({ target: schema.platformSettings.key, set: { value, updatedBy: v.user.id, updatedAt: new Date() } });
  invalidateSettings();
  await audit(v.user.id, "settings_ambulance_verification", "settings", null, JSON.stringify(value), await clientIp());
  return done({ ok: "Saved." });
}
