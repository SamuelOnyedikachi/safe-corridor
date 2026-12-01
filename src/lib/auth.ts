import { cookies, headers } from "next/headers";
import { cache } from "react";
import { createHash, randomBytes } from "crypto";
import { hash, verify } from "@node-rs/argon2";
import { db, schema } from "@/db";
import { and, eq, gt } from "drizzle-orm";
import type { User } from "@/db/schema";

export const COOKIE = "sc_session";
const HOURS = 12;

export const superAdminUsername = () => (process.env.SUPER_ADMIN_USERNAME ?? "oluebube").toLowerCase();
export function hashPassword(pw: string) { return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 }); }
export function verifyPassword(h: string, pw: string) { return verify(h, pw).catch(() => false); }
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + HOURS * 3_600_000);
  await db.insert(schema.sessions).values({ id: sha(token), userId, expiresAt });
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", expires: expiresAt,
    secure: (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production",
  });
}

export async function destroySession() {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) await db.delete(schema.sessions).where(eq(schema.sessions.id, sha(t)));
  jar.delete(COOKIE);
}

export type Role = (typeof schema.roleEnum.enumValues)[number];
export interface Membership { tenantId: string; tenantName: string; tenantType: string; role: Role }
export interface Viewer { user: User; isSuperAdmin: boolean; memberships: Membership[] }

export async function viewerFor(u: User): Promise<Viewer> {
  const rows = await db.select({ tenantId: schema.memberships.tenantId, role: schema.memberships.role, tenantName: schema.tenants.name, tenantType: schema.tenants.type })
    .from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId)).where(eq(schema.memberships.userId, u.id));
  return { user: u, isSuperAdmin: u.isSuperAdmin, memberships: rows };
}

export const getViewer = cache(async (): Promise<Viewer | null> => {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (!t) return null;
  const [row] = await db.select({ user: schema.users }).from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, sha(t)), gt(schema.sessions.expiresAt, new Date())));
  if (!row || row.user.status !== "active") return null;
  return viewerFor(row.user);
});

export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || null;
}
