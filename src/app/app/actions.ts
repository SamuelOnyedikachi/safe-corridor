"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { clientIp, destroySession } from "@/lib/auth";
import { markArrivedByStaff, scanTicket } from "@/lib/arrival";
import { isAppSlug } from "@/lib/apps";
import { allowShared } from "@/lib/rateLimit";

export async function scanBoard(raw: string) { return scan(raw, "board"); }
export async function scanOut(raw: string) { return scan(raw, "disembark"); }

async function scan(raw: string, mode: "board" | "disembark") {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  if (!(await allowShared(`scan:${v.user.id}`, 120, 60_000))) return { error: "Too many scans. Wait a moment." };
  const r = await scanTicket(v, String(raw).slice(0, 600), mode, await clientIp());
  if ("tripId" in r && r.tripId) { revalidatePath("/app/agent"); revalidatePath("/app/park"); revalidatePath(`/park/trips/${r.tripId}`); }
  return "error" in r && r.error ? { error: r.error } : { ok: (r as { ok: string }).ok };
}

export async function parkArrive(tripId: string) {
  const v = await getActiveViewer();
  if (!v) return;
  const r = await markArrivedByStaff(v, String(tripId), await clientIp());
  if ("tripId" in r) { revalidatePath("/app/park"); revalidatePath(`/park/trips/${r.tripId}`); }
}

export async function appSignOut(slug: string) {
  await destroySession();
  redirect(slug === "home" || slug === "app" || isAppSlug(slug) ? "/app" : "/login");
}
