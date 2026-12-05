"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { requestManifest, decideManifestRequest } from "@/lib/manifestAccess";

export async function submitManifestRequest(tripId: string, _: { error?: string; ok?: string }, fd: FormData) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const r = await requestManifest(v, tripId, String(fd.get("reason") ?? ""), await clientIp());
  revalidatePath(`/trips/${tripId}/manifest`);
  return "error" in r ? { error: r.error } : { ok: r.ok };
}

export async function reviewManifestRequest(requestId: string, approve: boolean) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const r = await decideManifestRequest(v, requestId, approve, await clientIp());
  return r;
}
