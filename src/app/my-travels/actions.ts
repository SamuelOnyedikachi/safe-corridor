"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { sendOtp, checkOtp } from "@/lib/otp";
import { normalizeNgPhone } from "@/lib/phone";
import { allow } from "@/lib/rateLimit";
import { pickClientIp } from "@/lib/net";
import { addTravelReport, createPassengerSession, destroyPassengerSession, getPassengerSession } from "@/lib/directory";

export type S = { error?: string; ok?: string; devCode?: string | null };

async function ip() {
  const h = await headers();
  return pickClientIp(h.get("x-forwarded-for"), h.get("x-real-ip")) ?? "unknown";
}

export async function requestPaxOtp(_: S, fd: FormData): Promise<S> {
  const phone = normalizeNgPhone(String(fd.get("phone") ?? ""));
  if (!phone) return { error: "Enter a valid Nigerian phone number." };
  if (!allow(`pax-otp-ip:${await ip()}`, 10, 10 * 60_000) || !allow(`pax-otp:${phone}`, 5, 10 * 60_000)) {
    return { error: "Too many codes. Wait a few minutes and try again." };
  }
  const r = await sendOtp(phone, "passenger_login");
  if (r.limited) return { error: "Three codes were already sent to this number. Wait, then try again." };
  return { ok: "We sent a code by SMS.", devCode: r.devCode };
}

export async function verifyPaxOtp(_: S, fd: FormData): Promise<S> {
  const phone = normalizeNgPhone(String(fd.get("phone") ?? ""));
  const code = String(fd.get("code") ?? "").trim();
  if (!phone || !code) return { error: "Enter the phone and the 6-digit code." };
  if (!allow(`pax-otp-try:${await ip()}`, 20, 10 * 60_000)) return { error: "Too many tries. Wait a few minutes." };
  if (!(await checkOtp(phone, "passenger_login", code))) return { error: "Wrong or expired code." };
  await createPassengerSession(phone);
  const next = String(fd.get("next") ?? "");
  redirect(next === "/app/passenger" ? next : "/my-travels");
}

export async function logoutPax(next?: string) {
  await destroyPassengerSession();
  redirect(next === "/app/passenger" ? next : "/my-travels");
}

export async function submitTravel(_: S, fd: FormData): Promise<S> {
  const sess = await getPassengerSession();
  if (!sess) return { error: "Sign in first." };
  if (!allow(`pax-add:${sess.phoneHash}`, 10, 60 * 60_000)) return { error: "You can add up to 10 travels per hour." };
  const phone = sess.phone;
  const r = await addTravelReport(phone, {
    name: String(fd.get("name") ?? ""),
    parkId: String(fd.get("parkId") ?? "") || null,
    tenantId: String(fd.get("tenantId") ?? "") || null,
    plate: String(fd.get("plate") ?? "") || null,
    travelDate: String(fd.get("travelDate") ?? ""),
    seat: String(fd.get("seat") ?? "") || null,
    nin: String(fd.get("nin") ?? "") || null,
    nokName: String(fd.get("nokName") ?? "") || null,
    nokPhone: String(fd.get("nokPhone") ?? "") || null,
    notes: String(fd.get("notes") ?? "") || null,
    tripId: String(fd.get("tripId") ?? "") || null,
    aiAssisted: fd.get("aiAssisted") === "1",
  });
  if ("error" in r && r.error) return { error: r.error };
  return { ok: r.ok };
}
