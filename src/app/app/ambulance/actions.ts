"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { crewAvailability, crewLocation, crewRespond, crewStatus, DISPATCH_STATUSES, type AmbulanceStatus } from "@/lib/ambulance";
import type { ActionResult } from "@/components/admin/ActionForm";

async function crew() { const v = await getActiveViewer(); return v && canUseApp(v, "ambulance") ? v : null; }
const out = (r: { error?: string; ok?: string | boolean }): ActionResult => { revalidatePath("/app/ambulance"); return { error: r.error, ok: typeof r.ok === "string" ? r.ok : undefined }; };

export async function respondJob(id: string, accept: boolean, reason?: string): Promise<ActionResult> {
  const v = await crew(); if (!v) return { error: "Sign in again." };
  return out(await crewRespond(v, id, accept, reason ?? null));
}
export async function moveJob(id: string, status: string, hospital?: string): Promise<ActionResult> {
  const v = await crew(); if (!v) return { error: "Sign in again." };
  if (!(DISPATCH_STATUSES as readonly string[]).includes(status)) return { error: "Unknown status." };
  return out(await crewStatus(v, id, status as AmbulanceStatus, hospital ?? null));
}
export async function shareJobLocation(id: string, lat: number, lon: number): Promise<ActionResult> {
  const v = await crew(); if (!v) return { error: "Sign in again." };
  const r = await crewLocation(v, id, Number(lat), Number(lon));
  return "error" in r ? { error: r.error } : { ok: "sent" };
}
export async function setAvailable(available: boolean): Promise<ActionResult> {
  const v = await crew(); if (!v) return { error: "Sign in again." };
  return out(await crewAvailability(v, available));
}
