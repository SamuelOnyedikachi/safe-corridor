"use server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { burnPasswordCheck, clientIp, createSession, destroySession, verifyPassword, viewerFor } from "@/lib/auth";
import { homeFor } from "@/lib/permissions";
import { safeRoleNext } from "@/lib/apps";
import { audit } from "@/lib/audit";
import { allowShared, clearShared } from "@/lib/rateLimit";
import { decrypt } from "@/lib/crypto";
import { PENDING_COOKIE, consumeRecoveryCode, readPending, safeNext, signPending, verifyTotp } from "@/lib/totp";

async function finish(u: typeof schema.users.$inferSelect, dest: string, ip: string | null, how: string) {
  await createSession(u.id);
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u.id));
  await audit(u.id, "login", "user", u.id, how, ip);
  const to = safeRoleNext(dest, await viewerFor(u));
  if (u.mustChangePassword) redirect(`/account?force=password&next=${encodeURIComponent(to)}`);
  redirect(to);
}

export async function login(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const username = String(fd.get("username") ?? "").trim().toLowerCase().slice(0, 80);
  const password = String(fd.get("password") ?? "").slice(0, 256);
  const ip = await clientIp();
  if (!(await allowShared(`login:${ip}`, 10, 10 * 60_000)) || !(await allowShared(`login-u:${username}`, 8, 10 * 60_000))) return { error: "Too many attempts. Wait 10 minutes." };
  const [u] = await db.select().from(schema.users).where(username.includes("@") ? eq(schema.users.email, username) : eq(schema.users.username, username));
  if (!u) await burnPasswordCheck(password);
  if (!u || u.status !== "active" || !(await verifyPassword(u.passwordHash, password))) {
    await audit(u?.id ?? null, "login_failed", "user", username, null, ip);
    return { error: "Wrong username or password." };
  }
  await clearShared(`login-u:${username}`);
  const next = safeNext(String(fd.get("next") ?? ""), "");
  if (u.totpEnabledAt && u.totpSecretEnc) {
    // Password is right; the session is only created after the second step.
    (await cookies()).set(PENDING_COOKIE, signPending(u.id, next), { httpOnly: true, sameSite: "lax", path: "/login", maxAge: 300, secure: (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production" });
    await audit(u.id, "login_password_ok", "user", u.id, "waiting for two-step code", ip);
    redirect("/login/2fa");
  }
  await finish(u, next, ip, "password");
  return {};
}

export async function verifySecondStep(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const jar = await cookies();
  const pending = readPending(jar.get(PENDING_COOKIE)?.value);
  if (!pending) redirect("/login?expired=1");
  const ip = await clientIp();
  if (!(await allowShared(`2fa:${pending.userId}`, 5, 10 * 60_000)) || !(await allowShared(`2fa-ip:${ip}`, 20, 10 * 60_000))) return { error: "Too many attempts. Wait 10 minutes." };
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, pending.userId));
  if (!u || u.status !== "active" || !u.totpEnabledAt || !u.totpSecretEnc) { jar.delete(PENDING_COOKIE); redirect("/login"); }
  const code = String(fd.get("code") ?? "").trim().slice(0, 20);
  let how = "";
  const step = /^\d[\d\s]{5,6}$/.test(code) ? verifyTotp(decrypt(u.totpSecretEnc), code, u.totpLastStep) : null;
  if (step != null) {
    // Conditional update so two parallel requests cannot both use the same code.
    const r = await db.update(schema.users).set({ totpLastStep: step }).where(and(eq(schema.users.id, u.id), or(isNull(schema.users.totpLastStep), lt(schema.users.totpLastStep, step)))).returning({ id: schema.users.id });
    if (r.length) how = "password + authenticator code";
  } else {
    const left = consumeRecoveryCode(u.totpRecovery, code);
    if (left) { await db.update(schema.users).set({ totpRecovery: left }).where(eq(schema.users.id, u.id)); how = `password + recovery code (${left.length} left)`; }
  }
  if (!how) { await audit(u.id, "login_2fa_failed", "user", u.id, null, ip); return { error: "That code is not right. Codes change every 30 seconds." }; }
  jar.delete(PENDING_COOKIE);
  await finish(u, pending.dest, ip, how);
  return {};
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
