import { pickClientIp } from "./net";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { createHash, randomBytes } from "crypto";
import { hash, verify } from "@node-rs/argon2";
import { db, schema } from "@/db";
import { and, eq, gt, ne } from "drizzle-orm";
import type { User } from "@/db/schema";

export const COOKIE = "sc_session";
const HOURS = 12;

export const superAdminUsername = () => (process.env.SUPER_ADMIN_USERNAME ?? "oluebube").toLowerCase();
export function hashPassword(pw: string) { return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 }); }
export function verifyPassword(h: string, pw: string) { return verify(h, pw).catch(() => false); }
let dummy: Promise<string> | null = null;
/** Spends the same time as a real check, so unknown usernames cannot be told apart by response time. */
export async function burnPasswordCheck(pw: string) { dummy ??= hashPassword("not-a-real-account-" + randomBytes(8).toString("hex")); await verifyPassword(await dummy, pw); }

/** Password rules: 10–128 characters, not the username, not one repeated character. */
export function passwordProblem(pw: string, username?: string): string | null {
  if (pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 128) return "Use at most 128 characters.";
  if (/^(.)\1+$/.test(pw)) return "Do not repeat one character.";
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return "Do not include your username.";
  return null;
}

/** Readable temporary password, e.g. "Kite-7342-Mango". The user must change it at first sign-in. */
export function tempPassword() {
  const W = ["Kite", "Mango", "River", "Cedar", "Amber", "Delta", "Lotus", "Comet", "Ember", "Falcon", "Harbor", "Island", "Jasper", "Maple", "Nova", "Orbit", "Pepper", "Quartz", "Savanna", "Tiger"];
  const r = randomBytes(4);
  return `${W[r[0] % W.length]}-${1000 + (r.readUInt16BE(1) % 9000)}-${W[r[3] % W.length]}`;
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const hashSessionToken = sha;
export const SESSION_HOURS = HOURS;

function cookieSecure() {
  return (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production";
}
export function sessionCookieOptions(expiresAt: Date) {
  return { httpOnly: true as const, sameSite: "lax" as const, path: "/", expires: expiresAt, secure: cookieSecure() };
}

/** Insert a sessions row and return the raw token (the cookie is not set). */
export async function issueSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + HOURS * 3_600_000);
  const id = sha(token);
  await db.insert(schema.sessions).values({ id, userId, expiresAt });
  return { token, expiresAt, id };
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(COOKIE, token, sessionCookieOptions(expiresAt));
}

export async function createSession(userId: string) {
  const { signInOnDevice } = await import("./deviceSession");
  const r = await signInOnDevice(userId, true);
  if ("error" in r) {
    // Cap reached: still sign this account in as the only-active cookie if attach failed?
    // Refuse and let the caller report the cap. Fall back to a lone session so a single
    // sign-in never fails just because the cookie could not be bundled.
    const s = await issueSession(userId);
    await setSessionCookie(s.token, s.expiresAt);
  }
}

/** Signs a user out everywhere (password reset, suspension), optionally keeping one session. */
export async function revokeSessions(userId: string, keepToken?: string) {
  const keep = keepToken ? sha(keepToken) : null;
  const { markLinksForRevokedSessions } = await import("./deviceSession");
  await markLinksForRevokedSessions(userId, keep);
  await db.delete(schema.sessions).where(keep ? and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, keep)) : eq(schema.sessions.userId, userId));
}
export async function currentToken() { return (await cookies()).get(COOKIE)?.value ?? null; }

export async function destroySession() {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) await db.delete(schema.sessions).where(eq(schema.sessions.id, sha(t)));
  jar.delete(COOKIE);
}

export type Role = (typeof schema.roleEnum.enumValues)[number];
/** groupKind: operator | private | government (the organisation's operator-like group). */
export interface Membership { tenantId: string; tenantName: string; tenantType: string; role: Role; groupKind?: string }
export interface Viewer { user: User; isSuperAdmin: boolean; memberships: Membership[] }

export async function viewerFor(u: User): Promise<Viewer> {
  const rows = await db.select({ tenantId: schema.memberships.tenantId, role: schema.memberships.role, tenantName: schema.tenants.name, tenantType: schema.tenants.type, groupKind: schema.tenants.groupKind })
    .from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .where(and(eq(schema.memberships.userId, u.id), eq(schema.tenants.status, "active")));
  return { user: u, isSuperAdmin: u.isSuperAdmin, memberships: rows };
}

/** Session token -> viewer. Shared by cookies (web), bearer tokens (mobile app) and the WebSocket server. */
export async function viewerFromToken(t: string | null | undefined): Promise<Viewer | null> {
  if (!t || t.length > 200) return null;
  const [row] = await db.select({ user: schema.users }).from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, sha(t)), gt(schema.sessions.expiresAt, new Date())));
  if (!row || row.user.status !== "active") return null;
  return viewerFor(row.user);
}

/** Bearer token from an Authorization header ("Bearer <token>"). */
export function bearerFrom(h: string | null | undefined) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(h ?? "");
  return m ? m[1] : null;
}

export const getViewer = cache(async (): Promise<Viewer | null> => {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value ?? bearerFrom((await headers()).get("authorization"));
  return viewerFromToken(t);
});

/** Issues a session token for the mobile app (same sessions table and expiry as the web cookie, returned once). */
export async function issueToken(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + HOURS * 3_600_000);
  await db.insert(schema.sessions).values({ id: sha(token), userId, expiresAt });
  return { token, expiresAt };
}
export async function revokeToken(token: string) { await db.delete(schema.sessions).where(eq(schema.sessions.id, sha(token))); }

export async function clientIp() {
  const h = await headers();
  return pickClientIp(h.get("x-forwarded-for"), h.get("x-real-ip"));
}
