"use server";
import { clientIp } from "@/lib/auth";
import { allowShared } from "@/lib/rateLimit";
import { submitApplication } from "@/lib/ambulance";
import type { ActionResult } from "@/components/admin/ActionForm";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => { const v = str(fd, k); return v ? Number(v) : null; };

/** Public: an ambulance service applies. Rate-limited per IP (5 an hour); documents are encrypted at rest. */
export async function applyAmbulance(_: ActionResult, fd: FormData): Promise<ActionResult> {
  if (str(fd, "website")) return { ok: "Application received." }; // honeypot
  if (!(await allowShared(`amb-join:${await clientIp()}`, 5, 3_600_000))) return { error: "Too many applications from this network. Try again in an hour." };
  const files = fd.getAll("docs").filter((f): f is File => f instanceof File && f.size > 0);
  const docs = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, bytes: Buffer.from(await f.arrayBuffer()) })));
  const r = await submitApplication({
    orgName: str(fd, "orgName"), providerType: str(fd, "providerType") as "government" | "private", contactName: str(fd, "contactName"), contactEmail: str(fd, "contactEmail"),
    phones: [str(fd, "phone1"), str(fd, "phone2"), str(fd, "phone3")].filter(Boolean), baseState: str(fd, "baseState"), baseLga: str(fd, "baseLga") || null,
    baseAddress: str(fd, "baseAddress") || null, baseLat: num(fd, "baseLat"), baseLon: num(fd, "baseLon"), highways: fd.getAll("highway").map(String).filter(Boolean),
    coverageKm: Number(str(fd, "coverageKm")) || 50, units: Number(str(fd, "units")) || 1, is24h: str(fd, "is24h") !== "no", hours: str(fd, "hours") || null, licenceNo: str(fd, "licenceNo") || null,
  }, docs);
  return "error" in r ? { error: r.error } : { ok: r.ok };
}
