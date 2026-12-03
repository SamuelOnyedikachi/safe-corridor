"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { clientIp } from "@/lib/auth";
import { setTravelReportStatus } from "@/lib/directory";

export async function reviewTravel(id: string, status: "confirmed" | "rejected", _: { error?: string; ok?: string }, fd: FormData) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in first." };
  const r = await setTravelReportStatus(v, id, status, String(fd.get("reason") ?? "") || null, await clientIp());
  revalidatePath("/passengers");
  return r;
}
