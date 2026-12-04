import { NextResponse } from "next/server";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { burnPasswordCheck, issueToken, verifyPassword, viewerFor } from "@/lib/auth";
import { allowShared, clearShared } from "@/lib/rateLimit";
import { requestIp } from "@/lib/net";
import { audit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { consumeRecoveryCode, verifyTotp } from "@/lib/totp";
import { homeFor } from "@/lib/permissions";
import { createHash } from "crypto";

export const dynamic = "force-dynamic";

/**
 * Mobile sign-in (Flutter app). Same accounts, password check, rate limits and two-step code as the web; returns a bearer token
 * (an ordinary 12-hour session) instead of a cookie. Accounts that must change their password are sent to the web first.
 */
export async function POST(req: Request) {
  const ip = requestIp(req);
  const j = await req.json().catch(() => ({})) as { identifier?: string; password?: string; code?: string; device?: string; app?: string };
  const id = String(j.identifier ?? "").trim().toLowerCase().slice(0, 80);
  const pw = String(j.password ?? "").slice(0, 256);
  if (!(await allowShared(`login:${ip}`, 10, 10 * 60_000)) || !(await allowShared(`login-u:${id}`, 8, 10 * 60_000))) return NextResponse.json({ error: "Too many attempts. Wait 10 minutes." }, { status: 429 });
  const [u] = await db.select().from(schema.users).where(id.includes("@") ? eq(schema.users.email, id) : eq(schema.users.username, id));
  if (!u) await burnPasswordCheck(pw);
  if (!u || u.status !== "active" || !(await verifyPassword(u.passwordHash, pw))) {
    await audit(u?.id ?? null, "login_failed", "user", id, "mobile", ip);
    return NextResponse.json({ error: "Wrong username or password." }, { status: 401 });
  }
  if (u.mustChangePassword) return NextResponse.json({ error: "Change your temporary password on the website first.", mustChangePassword: true }, { status: 403 });
  if (u.totpEnabledAt && u.totpSecretEnc) {
    const code = String(j.code ?? "").trim();
    if (!code) return NextResponse.json({ error: "Enter your two-step code.", needsCode: true }, { status: 401 });
    if (!(await allowShared(`2fa:${u.id}`, 5, 10 * 60_000))) return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    const step = /^\d{6}$/.test(code) ? verifyTotp(decrypt(u.totpSecretEnc), code, u.totpLastStep) : null;
    let ok = false;
    if (step != null) ok = (await db.update(schema.users).set({ totpLastStep: step }).where(and(eq(schema.users.id, u.id), or(isNull(schema.users.totpLastStep), lt(schema.users.totpLastStep, step)))).returning({ id: schema.users.id })).length > 0;
    else { const left = consumeRecoveryCode(u.totpRecovery, code); if (left) { await db.update(schema.users).set({ totpRecovery: left }).where(eq(schema.users.id, u.id)); ok = true; } }
    if (!ok) return NextResponse.json({ error: "That code is not right.", needsCode: true }, { status: 401 });
  }
  await clearShared(`login-u:${id}`);
  const { token, expiresAt } = await issueToken(u.id);
  await db.insert(schema.deviceTokens).values({ sessionId: createHash("sha256").update(token).digest("hex"), userId: u.id, deviceName: String(j.device ?? "").slice(0, 80) || null, app: String(j.app ?? "").slice(0, 20) || null }).onConflictDoNothing();
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, u.id));
  await audit(u.id, "login", "user", u.id, `mobile${j.app ? ` (${String(j.app).slice(0, 20)})` : ""}`, ip);
  const v = await viewerFor(u);
  return NextResponse.json({ token, expiresAt: expiresAt.toISOString(), user: { id: u.id, name: u.displayName, email: u.email }, roles: v.memberships.map((m) => ({ role: m.role, tenantId: m.tenantId, tenant: m.tenantName })), isSuperAdmin: v.isSuperAdmin, home: homeFor(v) });
}
