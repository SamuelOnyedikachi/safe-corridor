"use server";
import { redirect } from "next/navigation";
import { getViewer, clientIp, destroySession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { signOutAllOnThisDevice, signOutUserOnThisDevice, switchToAccount } from "@/lib/deviceSession";
import { homeFor } from "@/lib/permissions";

export async function switchAccount(fd: FormData) {
  const v = await getViewer();
  if (!v) redirect("/login");
  const userId = String(fd.get("userId") ?? "");
  if (!userId) redirect(homeFor(v));
  if (userId === v.user.id) redirect(homeFor(v));
  const r = await switchToAccount(userId);
  if ("error" in r) redirect(homeFor(v));
  await audit(v.user.id, "account_switch", "user", userId, "switched on this device", await clientIp());
  redirect(r.home);
}

export async function signOutAccount(fd: FormData) {
  const v = await getViewer();
  if (!v) redirect("/login");
  const userId = String(fd.get("userId") ?? v.user.id);
  const r = await signOutUserOnThisDevice(userId);
  // No device-session row (older sign-in): end this browser's session directly so "Sign out" always works.
  if (!r.home && userId === v.user.id) await destroySession();
  await audit(v.user.id, "logout", "user", userId, userId === v.user.id ? "this account" : "switched account", await clientIp());
  if (r.home) redirect(r.home);
  redirect("/login");
}

export async function signOutEveryAccount() {
  const v = await getViewer();
  await signOutAllOnThisDevice();
  if (v) await audit(v.user.id, "logout", "user", v.user.id, "all accounts on this device", await clientIp());
  redirect("/login");
}
