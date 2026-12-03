"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { clientIp } from "@/lib/auth";
import { sendMessage, markRead, type MessageScope } from "@/lib/messages";

export async function sendControlMessage(_: { error?: string; ok?: string }, fd: FormData): Promise<{ error?: string; ok?: string }> {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in first." };
  const tenantId = String(fd.get("tenantId") ?? "");
  const scope = String(fd.get("scope") ?? "driver") as MessageScope;
  if (!["driver", "route", "operator"].includes(scope)) return { error: "Pick who to send to." };
  const r = await sendMessage({
    viewer: v, tenantId, scope,
    body: String(fd.get("body") ?? ""),
    toDriverId: String(fd.get("toDriverId") ?? "") || null,
    routeId: String(fd.get("routeId") ?? "") || null,
    tripId: String(fd.get("tripId") ?? "") || null,
    incidentId: String(fd.get("incidentId") ?? "") || null,
    sms: fd.get("sms") === "on",
    ip: await clientIp(),
  });
  if ("error" in r && r.error) return { error: r.error };
  revalidatePath("/control");
  return { ok: r.ok };
}

export async function markMessagesRead() {
  const v = await getActiveViewer();
  if (!v) return;
  await markRead(v.user.id);
}
