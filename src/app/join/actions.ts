"use server";
import { joinByPlatePin, joinByQr } from "@/lib/walkon";
import { clientIp } from "@/lib/auth";
import { allowShared } from "@/lib/rateLimit";

export async function joinTrip(_: { error?: string; ok?: string; url?: string }, fd: FormData) {
  if (!(await allowShared(`walkon:${await clientIp()}`, 20, 15 * 60_000))) return { error: "Too many attempts. Try later." };
  const input = {
    name: String(fd.get("name") ?? ""), phone: String(fd.get("phone") ?? ""),
    nokName: String(fd.get("nokName") ?? ""), nokPhone: String(fd.get("nokPhone") ?? ""),
  };
  const lat = Number(fd.get("lat")), lon = Number(fd.get("lon"));
  const at = Number.isFinite(lat) && Number.isFinite(lon) && fd.get("lat") !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  const { getActiveViewer } = await import("@/lib/guard");
  const v = await getActiveViewer().catch(() => null);
  Object.assign(input, { at, userId: v?.user.id ?? null });
  const qr = String(fd.get("qr") ?? "");
  const r = qr
    ? await joinByQr(qr, input, await clientIp())
    : await joinByPlatePin(String(fd.get("plate") ?? ""), String(fd.get("pin") ?? ""), input, await clientIp());
  if ("error" in r) return { error: r.error };
  return { ok: r.ok, url: r.url };
}
