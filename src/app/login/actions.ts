"use server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { burnPasswordCheck, clientIp, verifyPassword, viewerFor } from "@/lib/auth";
import { homeFor } from "@/lib/permissions";
import { safeRoleNext } from "@/lib/apps";
import { audit } from "@/lib/audit";
import { allowShared, clearShared } from "@/lib/rateLimit";
import { decrypt } from "@/lib/crypto";
import { PENDING_COOKIE, consumeRecoveryCode, readPending, safeNext, signPending, verifyTotp } from "@/lib/totp";
import { parseLoginBatch } from "@/lib/multiLogin";
import { findUserByLoginId, identRateKey } from "@/lib/loginIdent";
import { currentDevice, liveAccounts, signInOnDevice, signOutAllOnThisDevice, signOutUserOnThisDevice } from "@/lib/deviceSession";
import { signedInNotice } from "@/lib/deviceState";
import { NOTICE_COOKIE, noticeCookieOpts } from "@/lib/loginNotice";

function pendingCookieOpts() {
  return { httpOnly: true as const, sameSite: "lax" as const, path: "/login", maxAge: 300, secure: (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production" };
}

async function setNotice(text: string | null) {
  const jar = await cookies();
  if (!text) { jar.delete(NOTICE_COOKIE); return; }
  jar.set(NOTICE_COOKIE, text, noticeCookieOpts());
}

async function finishOne(u: typeof schema.users.$inferSelect, dest: string, ip: string | null, how: string, deviceId: string | null, makeActive: boolean) {
  const r = await signInOnDevice(u.id, makeActive);
  if ("error" in r) return { capped: true as const };
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u.id));
  await audit(u.id, "login", "user", u.id, deviceId ? `${how}; device ${deviceId}` : how, ip);
  return { capped: false as const, user: u };
}

async function goHome(u: typeof schema.users.$inferSelect, dest: string, notice: string | null) {
  if (notice) await setNotice(notice);
  const to = safeRoleNext(dest, await viewerFor(u));
  if (u.mustChangePassword) redirect(`/account?force=password&next=${encodeURIComponent(to)}`);
  redirect(to);
}

export async function login(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const rawId = String(fd.get("username") ?? "").trim().slice(0, 800);
  const rawPw = String(fd.get("password") ?? "").slice(0, 2000);
  const add = String(fd.get("add") ?? "") === "1";
  const next = safeNext(String(fd.get("next") ?? ""), "");
  if (!rawId || !rawPw) return { error: "Enter your username and password." };
  const ip = await clientIp();
  const pairs = parseLoginBatch(rawId, rawPw);
  if (!pairs.length) return { error: "Enter your username and password." };

  const already = await currentDevice();
  const live = already ? await liveAccounts(already.id) : [];
  let slots = Math.max(0, 10 - live.length);
  const ok: typeof schema.users.$inferSelect[] = [];
  const need2fa: typeof schema.users.$inferSelect[] = [];
  const seen = new Set<string>(live.map((r) => r.user.id));

  for (const pair of pairs) {
    const key = identRateKey(pair.identifier);
    const ipOk = await allowShared(`login:${ip}`, 10, 10 * 60_000);
    const uOk = await allowShared(`login-u:${key}`, 8, 10 * 60_000);
    if (!ipOk || !uOk) { await burnPasswordCheck(pair.password || "x"); continue; }
    const u = await findUserByLoginId(pair.identifier);
    if (!u) { await burnPasswordCheck(pair.password || "x"); await audit(null, "login_failed", "user", key, null, ip); continue; }
    if (u.status !== "active" || !pair.password || !(await verifyPassword(u.passwordHash, pair.password))) {
      await audit(u.id, "login_failed", "user", u.id, null, ip);
      continue;
    }
    await clearShared(`login-u:${key}`);
    if (seen.has(u.id)) { ok.push(u); continue; }
    if (u.totpEnabledAt && u.totpSecretEnc) { need2fa.push(u); seen.add(u.id); continue; }
    if (slots <= 0) continue;
    const r = await finishOne(u, next, ip, "password", already?.id ?? null, ok.length === 0);
    if (r.capped) continue;
    ok.push(u);
    seen.add(u.id);
    slots--;
  }

  const attempted = pairs.length;
  const notice = signedInNotice(ok.length + need2fa.length > 0 && need2fa.length ? ok.length : ok.length, attempted);
  // 2FA accounts are not yet signed; notice is set after the queue finishes.

  if (need2fa.length) {
    const first = need2fa[0]!;
    const rest = need2fa.slice(1).map((u) => u.id);
    (await cookies()).set(PENDING_COOKIE, signPending(first.id, next, { rest, signed: ok.length, attempted, add }), pendingCookieOpts());
    await audit(first.id, "login_password_ok", "user", first.id, "waiting for two-step code", ip);
    redirect("/login/2fa");
  }

  if (!ok.length) return { error: "Wrong username or password." };
  const active = ok[0]!;
  await goHome(active, next, signedInNotice(ok.length, attempted));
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
    const r = await db.update(schema.users).set({ totpLastStep: step }).where(and(eq(schema.users.id, u.id), or(isNull(schema.users.totpLastStep), lt(schema.users.totpLastStep, step)))).returning({ id: schema.users.id });
    if (r.length) how = "password + authenticator code";
  } else {
    const left = consumeRecoveryCode(u.totpRecovery, code);
    if (left) { await db.update(schema.users).set({ totpRecovery: left }).where(eq(schema.users.id, u.id)); how = `password + recovery code (${left.length} left)`; }
  }
  if (!how) { await audit(u.id, "login_2fa_failed", "user", u.id, null, ip); return { error: "That code is not right. Codes change every 30 seconds." }; }

  const already = await currentDevice();
  const r = await finishOne(u, pending.dest, ip, how, already?.id ?? null, (pending.signed ?? 0) === 0);
  const signed = (pending.signed ?? 0) + (r.capped ? 0 : 1);

  if (pending.rest && pending.rest.length) {
    const nextId = pending.rest[0]!;
    const rest = pending.rest.slice(1);
    jar.set(PENDING_COOKIE, signPending(nextId, pending.dest, { rest, signed, attempted: pending.attempted, add: pending.add }), pendingCookieOpts());
    await audit(nextId, "login_password_ok", "user", nextId, "waiting for two-step code", ip);
    redirect("/login/2fa");
  }

  jar.delete(PENDING_COOKIE);
  if (signed === 0) return { error: "Sign in again." };
  const [active] = await db.select().from(schema.users).where(eq(schema.users.id, r.capped ? pending.userId : u.id));
  const who = active ?? u;
  await goHome(who, pending.dest, signedInNotice(signed, pending.attempted ?? 1));
  return {};
}

export async function logout() {
  const { getViewer } = await import("@/lib/auth");
  const v = await getViewer();
  const r = v ? await signOutUserOnThisDevice(v.user.id) : { home: null };
  if (!v) await signOutAllOnThisDevice();
  if (r.home) redirect(r.home);
  redirect("/login");
}

export async function logoutAll() {
  await signOutAllOnThisDevice();
  redirect("/login");
}
