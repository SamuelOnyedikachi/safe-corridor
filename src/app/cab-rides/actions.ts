"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { nairaToKobo } from "@/lib/money";
import { setFare } from "@/lib/rides";

export async function saveFare(_: unknown, fd: FormData): Promise<{ ok?: string; error?: string }> {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in first." };
  const k = (n: string) => nairaToKobo(String(fd.get(n) ?? "")) ?? -1;
  const r = await setFare(v, String(fd.get("tenantId") ?? ""), { baseKobo: k("base"), perKmKobo: k("perKm"), minKobo: k("min") });
  if ("error" in r) return { error: r.error };
  revalidatePath("/cab-rides");
  return { ok: "Fare saved." };
}
