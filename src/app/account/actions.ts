"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, currentToken, getViewer, hashPassword, passwordProblem, revokeSessions, verifyPassword } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { allow } from "@/lib/rateLimit";
import { normalizeNgPhone } from "@/lib/phone";
import type { ActionResult } from "@/components/admin/ActionForm";
import { revalidatePath } from "next/cache";
import { decrypt, encrypt } from "@/lib/crypto";
import { consumeRecoveryCode, newRecoveryCodes, newTotpSecret, recoveryHash, safeNext, verifyTotp } from "@/lib/totp";
import { getSettings } from "@/lib/settings";
import { needs2fa } from "@/lib/permissions";

export async function changePassword(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  if (!allow(`pwchange:${v.user.id}`, 6, 10 * 60_000)) return { error: "Too many attempts. Wait 10 minutes." };
  const current = String(fd.get("current") ?? ""), next = String(fd.get("next") ?? ""), again = String(fd.get("again") ?? "");
  if (!(await verifyPassword(v.user.passwordHash, current))) { await audit(v.user.id, "password_change_failed", "user", v.user.id, "wrong current password", await clientIp()); return { error: "Your current password is wrong." }; }
  const problem = passwordProblem(next, v.user.username);
  if (problem) return { error: problem };
  if (next !== again) return { error: "The new passwords do not match." };
  if (next === current) return { error: "Choose a password different from the current one." };
  await db.update(schema.users).set({ passwordHash: await hashPassword(next), mustChangePassword: false, passwordChangedAt: new Date() }).where(eq(schema.users.id, v.user.id));
  await revokeSessions(v.user.id, (await currentToken()) ?? undefined);
  await audit(v.user.id, "password_change", "user", v.user.id, "other sessions signed out", await clientIp());
  const dest = String(fd.get("dest") ?? "");
  const to = safeNext(dest, "");
  if (v.user.mustChangePassword && to && !to.startsWith("/account")) redirect(to);
  return { ok: "Password changed. Your other sessions were signed out." };
}

export async function updateProfile(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  const name = String(fd.get("displayName") ?? "").trim();
  if (name.length < 3 || name.length > 80) return { error: "Name needs 3–80 characters." };
  const raw = String(fd.get("phone") ?? "").trim();
  const phone = raw ? normalizeNgPhone(raw) : null;
  if (raw && !phone) return { error: "That is not a valid Nigerian phone number." };
  await db.update(schema.users).set({ displayName: name, phone }).where(eq(schema.users.id, v.user.id));
  await audit(v.user.id, "profile_update", "user", v.user.id, phone !== v.user.phone ? "phone changed" : null, await clientIp());
  return { ok: "Saved." };
}

export async function signOutOthers(_: ActionResult): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  await revokeSessions(v.user.id, (await currentToken()) ?? undefined);
  await audit(v.user.id, "sessions_revoke", "user", v.user.id, "signed out other devices", await clientIp());
  return { ok: "Signed out of every other device." };
}

// ---- Two-step sign-in (TOTP) ------------------------------------------------------------------
async function checkSecondFactor(u: typeof schema.users.$inferSelect, code: string): Promise<{ step?: number; recoveryLeft?: string[] } | null> {
  if (!u.totpSecretEnc) return null;
  const step = verifyTotp(decrypt(u.totpSecretEnc), code, u.totpLastStep);
  if (step != null) return { step };
  const left = consumeRecoveryCode(u.totpRecovery, code);
  return left ? { recoveryLeft: left } : null;
}

export async function startTwoFactor(_: ActionResult, __: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  if (v.user.totpEnabledAt) return { error: "Two-step sign-in is already on." };
  await db.update(schema.users).set({ totpPendingEnc: encrypt(newTotpSecret()) }).where(eq(schema.users.id, v.user.id));
  revalidatePath("/account");
  return { ok: "Scan the code with your authenticator app." };
}

export async function cancelTwoFactorSetup(_: ActionResult, __: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  await db.update(schema.users).set({ totpPendingEnc: null }).where(eq(schema.users.id, v.user.id));
  revalidatePath("/account");
  return { ok: "Set-up cancelled." };
}

export async function confirmTwoFactor(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v) return { error: "Sign in again." };
  if (!allow(`totp-setup:${v.user.id}`, 8, 10 * 60_000)) return { error: "Too many attempts. Wait 10 minutes." };
  if (!v.user.totpPendingEnc) return { error: "Start the set-up first." };
  const secret = decrypt(v.user.totpPendingEnc);
  const step = verifyTotp(secret, String(fd.get("code") ?? ""), null);
  if (step == null) return { error: "That code is not right. Check the phone's clock and try the newest code." };
  const codes = newRecoveryCodes();
  await db.update(schema.users).set({ totpSecretEnc: v.user.totpPendingEnc, totpPendingEnc: null, totpEnabledAt: new Date(), totpLastStep: step, totpRecovery: codes.map(recoveryHash) }).where(eq(schema.users.id, v.user.id));
  await revokeSessions(v.user.id, (await currentToken()) ?? undefined);
  await audit(v.user.id, "2fa_enable", "user", v.user.id, "other sessions signed out", await clientIp());
  // No revalidate here: the page would re-render into the "on" state and drop the one-time codes before they are read.
  return { ok: "Two-step sign-in is on.", secret: codes.join("\n"), secretLabel: "Recovery codes. Each works once if you lose your phone. Print them or keep them somewhere safe. They are not shown again." };
}

export async function newRecoveryCodesAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v || !v.user.totpEnabledAt) return { error: "Two-step sign-in is off." };
  if (!allow(`totp-codes:${v.user.id}`, 6, 10 * 60_000)) return { error: "Too many attempts. Wait 10 minutes." };
  const ok = await checkSecondFactor(v.user, String(fd.get("code") ?? ""));
  if (!ok || ok.recoveryLeft) return { error: "Enter a current code from your authenticator app." };
  const codes = newRecoveryCodes();
  await db.update(schema.users).set({ totpRecovery: codes.map(recoveryHash), totpLastStep: ok.step }).where(eq(schema.users.id, v.user.id));
  await audit(v.user.id, "2fa_recovery_codes", "user", v.user.id, "new recovery codes", await clientIp());
  return { ok: "New recovery codes. The old ones no longer work.", secret: codes.join("\n"), secretLabel: "Shown once. Print them or keep them somewhere safe." };
}

export async function disableTwoFactor(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getViewer();
  if (!v || !v.user.totpEnabledAt) return { error: "Two-step sign-in is off." };
  if ((await getSettings()).require2fa && needs2fa(v)) return { error: "Two-step sign-in is required for your role. To move it to a new phone, set up again after the super admin resets it, or keep using this one." };
  if (!allow(`totp-off:${v.user.id}`, 6, 10 * 60_000)) return { error: "Too many attempts. Wait 10 minutes." };
  if (!(await verifyPassword(v.user.passwordHash, String(fd.get("password") ?? "")))) return { error: "Your password is wrong." };
  const ok = await checkSecondFactor(v.user, String(fd.get("code") ?? ""));
  if (!ok) return { error: "Enter a current code or a recovery code." };
  await db.update(schema.users).set({ totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null, totpRecovery: null }).where(eq(schema.users.id, v.user.id));
  await audit(v.user.id, "2fa_disable", "user", v.user.id, null, await clientIp());
  revalidatePath("/account");
  return { ok: "Two-step sign-in is off." };
}
