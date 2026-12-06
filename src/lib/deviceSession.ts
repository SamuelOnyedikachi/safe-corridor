import "server-only";
import { cookies, headers } from "next/headers";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db, schema } from "@/db";
import { hmac } from "./crypto";
import { clientIp, COOKIE, hashSessionToken, issueSession, sessionCookieOptions, setSessionCookie } from "./auth";
import { MAX_DEVICE_ACCOUNTS, nextActiveAfterSignOut } from "./deviceState";
import { homeFor } from "./permissions";
import { viewerFor } from "./auth";

export const DEVICE_COOKIE = "sc_device";
export { MAX_DEVICE_ACCOUNTS };

function cookieSecure() {
  return (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production";
}

export async function deviceCookieOptions(expiresAt: Date) {
  return { httpOnly: true as const, sameSite: "lax" as const, path: "/", expires: expiresAt, secure: cookieSecure() };
}

async function finger() {
  const ip = await clientIp();
  const ua = (await headers()).get("user-agent") ?? "";
  return {
    ipHash: ip ? hmac(ip, "device-ip") : null,
    uaHash: ua ? hmac(ua, "device-ua") : null,
  };
}

async function loadDeviceByToken(token: string | undefined | null) {
  if (!token || token.length > 200) return null;
  const [row] = await db.select().from(schema.deviceSessions)
    .where(and(eq(schema.deviceSessions.tokenHash, hashSessionToken(token)), isNull(schema.deviceSessions.revokedAt), gt(schema.deviceSessions.expiresAt, new Date())));
  return row ?? null;
}

export async function currentDeviceToken() {
  return (await cookies()).get(DEVICE_COOKIE)?.value ?? null;
}

export async function currentDevice() {
  return loadDeviceByToken(await currentDeviceToken());
}

/** Live (not signed-out, session still valid) accounts on a device, newest last-active first. */
export async function liveAccounts(deviceId: string) {
  const now = new Date();
  return db.select({
    link: schema.deviceAccounts,
    session: schema.sessions,
    user: schema.users,
  }).from(schema.deviceAccounts)
    .innerJoin(schema.sessions, eq(schema.sessions.id, schema.deviceAccounts.sessionId))
    .innerJoin(schema.users, eq(schema.users.id, schema.deviceAccounts.userId))
    .where(and(
      eq(schema.deviceAccounts.deviceId, deviceId),
      isNull(schema.deviceAccounts.signedOutAt),
      gt(schema.sessions.expiresAt, now),
      eq(schema.users.status, "active"),
    ));
}

export async function ensureDevice(): Promise<{ id: string; token: string; expiresAt: Date }> {
  const existingTok = await currentDeviceToken();
  const existing = await loadDeviceByToken(existingTok);
  if (existing && existingTok) {
    const { ipHash, uaHash } = await finger();
    const expiresAt = existing.expiresAt > new Date() ? existing.expiresAt : new Date(Date.now() + 12 * 3_600_000);
    await db.update(schema.deviceSessions).set({ lastSeenAt: new Date(), ipHash, uaHash }).where(eq(schema.deviceSessions.id, existing.id));
    return { id: existing.id, token: existingTok, expiresAt };
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 12 * 3_600_000);
  const { ipHash, uaHash } = await finger();
  const [row] = await db.insert(schema.deviceSessions).values({
    tokenHash: hashSessionToken(token), expiresAt, ipHash, uaHash,
  }).returning();
  (await cookies()).set(DEVICE_COOKIE, token, await deviceCookieOptions(expiresAt));
  return { id: row.id, token, expiresAt };
}

/**
 * Join an already-issued account session to this browser's device session.
 * Respects the 10-account cap. Signing this account in does not drop others.
 */
export async function attachAccount(userId: string, sessionToken: string, sessionExpires: Date, makeActive = true): Promise<{ ok: true } | { error: "cap" }> {
  const device = await ensureDevice();
  const live = await liveAccounts(device.id);
  const already = live.find((r) => r.user.id === userId);
  const sessionId = hashSessionToken(sessionToken);

  if (already) {
    const oldSid = already.link.sessionId;
    await db.update(schema.deviceAccounts).set({ sessionId, lastActiveAt: new Date(), signedOutAt: null }).where(eq(schema.deviceAccounts.id, already.link.id));
    if (oldSid && oldSid !== sessionId) {
      await db.delete(schema.sessions).where(eq(schema.sessions.id, oldSid));
    }
  } else {
    if (live.length >= MAX_DEVICE_ACCOUNTS) return { error: "cap" };
    await db.insert(schema.deviceAccounts).values({
      deviceId: device.id, userId, sessionId, lastActiveAt: new Date(),
    });
  }

  const expiresAt = sessionExpires > device.expiresAt ? sessionExpires : device.expiresAt;
  const { ipHash, uaHash } = await finger();
  await db.update(schema.deviceSessions).set({
    lastSeenAt: new Date(), expiresAt, ipHash, uaHash,
    activeUserId: makeActive ? userId : undefined,
  }).where(eq(schema.deviceSessions.id, device.id));
  (await cookies()).set(DEVICE_COOKIE, device.token, await deviceCookieOptions(expiresAt));
  if (makeActive) await setSessionCookie(sessionToken, sessionExpires);
  return { ok: true };
}

/** Issue a session, attach it to this device, and make it the active account. */
export async function signInOnDevice(userId: string, makeActive = true): Promise<{ ok: true; token: string } | { error: "cap" }> {
  const s = await issueSession(userId);
  const r = await attachAccount(userId, s.token, s.expiresAt, makeActive);
  if ("error" in r) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, s.id));
    return r;
  }
  return { ok: true as const, token: s.token };
}

export async function switchToAccount(userId: string): Promise<{ ok: true; home: string } | { error: string }> {
  const device = await currentDevice();
  if (!device) return { error: "Sign in again." };
  const live = await liveAccounts(device.id);
  const hit = live.find((r) => r.user.id === userId);
  if (!hit || !hit.link.sessionId) return { error: "That account is not signed in on this device." };
  // We need the raw session token to set the cookie, but only the hash is stored.
  // Each account keeps its own session row; switching cannot recover the raw token from the hash.
  // So we issue a fresh session for the target account and retire the previous row for that account only.
  const s = await issueSession(userId);
  const oldSid = hit.link.sessionId;
  await db.update(schema.deviceAccounts).set({ sessionId: s.id, lastActiveAt: new Date() }).where(eq(schema.deviceAccounts.id, hit.link.id));
  if (oldSid && oldSid !== s.id) await db.delete(schema.sessions).where(eq(schema.sessions.id, oldSid));
  await db.update(schema.deviceSessions).set({ activeUserId: userId, lastSeenAt: new Date() }).where(eq(schema.deviceSessions.id, device.id));
  await setSessionCookie(s.token, s.expiresAt);
  const v = await viewerFor(hit.user);
  return { ok: true, home: homeFor(v) };
}

export type SwitcherAccount = {
  userId: string;
  displayName: string;
  username: string;
  roleLabel: string;
  org: string;
  isActive: boolean;
  isSuperAdmin: boolean;
  initials: string;
};

const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Operator control", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park", finance: "Finance", ambulance: "Ambulance crew",
};

function initials(n: string) {
  return n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

export function roleAndOrg(user: { isSuperAdmin: boolean; displayName: string }, memberships: { role: string; tenantName: string }[]) {
  const roleLabel = user.isSuperAdmin ? "Super admin" : [...new Set(memberships.map((m) => ROLE_LABEL[m.role] ?? m.role))].join(", ") || "Signed in";
  const org = [...new Set(memberships.map((m) => m.tenantName))].slice(0, 2).join(" · ");
  return { roleLabel, org };
}

export async function listSwitcherAccounts(): Promise<SwitcherAccount[]> {
  const device = await currentDevice();
  if (!device) return [];
  const live = await liveAccounts(device.id);
  const userIds = live.map((r) => r.user.id);
  const mem = userIds.length
    ? await db.select({ userId: schema.memberships.userId, role: schema.memberships.role, tenantName: schema.tenants.name })
      .from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
      .where(and(inArray(schema.memberships.userId, userIds), eq(schema.tenants.status, "active")))
    : [];
  const byUser = new Map<string, typeof mem>();
  for (const m of mem) byUser.set(m.userId, [...(byUser.get(m.userId) ?? []), m]);
  const activeId = device.activeUserId;
  await db.update(schema.deviceSessions).set({ lastSeenAt: new Date() }).where(eq(schema.deviceSessions.id, device.id));
  return live.map((r) => {
    const { roleLabel, org } = roleAndOrg(r.user, byUser.get(r.user.id) ?? []);
    return {
      userId: r.user.id,
      displayName: r.user.displayName,
      username: r.user.username,
      roleLabel,
      org,
      isActive: r.user.id === activeId,
      isSuperAdmin: r.user.isSuperAdmin,
      initials: initials(r.user.displayName),
    };
  }).sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.displayName.localeCompare(b.displayName));
}

async function markSignedOut(deviceId: string, userId: string) {
  const now = new Date();
  const [row] = await db.update(schema.deviceAccounts).set({ signedOutAt: now })
    .where(and(eq(schema.deviceAccounts.deviceId, deviceId), eq(schema.deviceAccounts.userId, userId), isNull(schema.deviceAccounts.signedOutAt)))
    .returning();
  if (row?.sessionId) await db.delete(schema.sessions).where(eq(schema.sessions.id, row.sessionId));
}

async function activateUser(deviceId: string, userId: string | null) {
  await db.update(schema.deviceSessions).set({ activeUserId: userId, lastSeenAt: new Date() }).where(eq(schema.deviceSessions.id, deviceId));
  if (!userId) {
    const jar = await cookies();
    jar.delete(COOKIE);
    return null;
  }
  const live = await liveAccounts(deviceId);
  const hit = live.find((r) => r.user.id === userId);
  if (!hit) { const jar = await cookies(); jar.delete(COOKIE); return null; }
  // Fresh session cookie for the remaining account (hash is not reversible).
  const s = await issueSession(userId);
  if (hit.link.sessionId && hit.link.sessionId !== s.id) await db.delete(schema.sessions).where(eq(schema.sessions.id, hit.link.sessionId));
  await db.update(schema.deviceAccounts).set({ sessionId: s.id, lastActiveAt: new Date() }).where(eq(schema.deviceAccounts.id, hit.link.id));
  await setSessionCookie(s.token, s.expiresAt);
  return viewerFor(hit.user);
}

export async function signOutUserOnThisDevice(userId: string): Promise<{ home: string | null }> {
  const device = await currentDevice();
  if (!device) return { home: null };
  const live = await liveAccounts(device.id);
  const ids = live.map((r) => r.user.id);
  if (!ids.includes(userId)) return { home: null };
  await markSignedOut(device.id, userId);
  const nextId = nextActiveAfterSignOut(ids, userId, device.activeUserId);
  const v = await activateUser(device.id, nextId);
  if (!nextId) {
    await db.update(schema.deviceSessions).set({ revokedAt: new Date() }).where(eq(schema.deviceSessions.id, device.id));
    (await cookies()).delete(DEVICE_COOKIE);
    (await cookies()).delete(COOKIE);
    return { home: null };
  }
  return { home: v ? homeFor(v) : "/" };
}

export async function signOutAllOnThisDevice() {
  const device = await currentDevice();
  const jar = await cookies();
  if (device) {
    const live = await liveAccounts(device.id);
    const sids = live.map((r) => r.link.sessionId).filter((x): x is string => !!x);
    await db.update(schema.deviceAccounts).set({ signedOutAt: new Date() })
      .where(and(eq(schema.deviceAccounts.deviceId, device.id), isNull(schema.deviceAccounts.signedOutAt)));
    if (sids.length) await db.delete(schema.sessions).where(inArray(schema.sessions.id, sids));
    await db.update(schema.deviceSessions).set({ revokedAt: new Date(), activeUserId: null }).where(eq(schema.deviceSessions.id, device.id));
  }
  jar.delete(DEVICE_COOKIE);
  jar.delete(COOKIE);
}

/** Mark this user's other (or all) device-account links as signed out when their sessions are revoked. */
export async function markLinksForRevokedSessions(userId: string, keepSessionId?: string | null) {
  const now = new Date();
  if (keepSessionId) {
    await db.update(schema.deviceAccounts).set({ signedOutAt: now })
      .where(and(eq(schema.deviceAccounts.userId, userId), isNull(schema.deviceAccounts.signedOutAt), sql`${schema.deviceAccounts.sessionId} is distinct from ${keepSessionId}`));
  } else {
    await db.update(schema.deviceAccounts).set({ signedOutAt: now })
      .where(and(eq(schema.deviceAccounts.userId, userId), isNull(schema.deviceAccounts.signedOutAt)));
  }
}

export type OwnDeviceRow = {
  id: string;
  isCurrent: boolean;
  lastSeenAt: Date;
  addedAt: Date;
  accounts: { userId: string; displayName: string; username: string }[];
};

/**
 * Devices this user is signed in on. Other people's accounts are only listed for the
 * current device (accounts this user signed in together here). Other devices hide them.
 */
export async function listOwnDevices(userId: string): Promise<OwnDeviceRow[]> {
  const current = await currentDevice();
  const links = await db.select({
    link: schema.deviceAccounts,
    device: schema.deviceSessions,
  }).from(schema.deviceAccounts)
    .innerJoin(schema.deviceSessions, eq(schema.deviceSessions.id, schema.deviceAccounts.deviceId))
    .where(and(
      eq(schema.deviceAccounts.userId, userId),
      isNull(schema.deviceAccounts.signedOutAt),
      isNull(schema.deviceSessions.revokedAt),
      gt(schema.deviceSessions.expiresAt, new Date()),
    ));
  const out: OwnDeviceRow[] = [];
  for (const row of links) {
    const isCurrent = current?.id === row.device.id;
    let accounts: OwnDeviceRow["accounts"] = [];
    if (isCurrent) {
      const live = await liveAccounts(row.device.id);
      accounts = live.map((r) => ({ userId: r.user.id, displayName: r.user.displayName, username: r.user.username }));
    }
    out.push({
      id: row.device.id,
      isCurrent,
      lastSeenAt: row.device.lastSeenAt,
      addedAt: row.link.addedAt,
      accounts,
    });
  }
  return out.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
}

export async function adminRevokeDevice(deviceId: string) {
  const live = await liveAccounts(deviceId);
  const sids = live.map((r) => r.link.sessionId).filter((x): x is string => !!x);
  await db.update(schema.deviceAccounts).set({ signedOutAt: new Date() })
    .where(and(eq(schema.deviceAccounts.deviceId, deviceId), isNull(schema.deviceAccounts.signedOutAt)));
  if (sids.length) await db.delete(schema.sessions).where(inArray(schema.sessions.id, sids));
  await db.update(schema.deviceSessions).set({ revokedAt: new Date(), activeUserId: null }).where(eq(schema.deviceSessions.id, deviceId));
}

export async function adminRevokeAccount(deviceId: string, userId: string) {
  await markSignedOut(deviceId, userId);
  const [device] = await db.select().from(schema.deviceSessions).where(eq(schema.deviceSessions.id, deviceId));
  if (device && device.activeUserId === userId) {
    const live = await liveAccounts(deviceId);
    const next = live[0]?.user.id ?? null;
    await db.update(schema.deviceSessions).set({ activeUserId: next, lastSeenAt: new Date() }).where(eq(schema.deviceSessions.id, deviceId));
    if (!next) await db.update(schema.deviceSessions).set({ revokedAt: new Date() }).where(eq(schema.deviceSessions.id, deviceId));
  }
}

export { sessionCookieOptions };
