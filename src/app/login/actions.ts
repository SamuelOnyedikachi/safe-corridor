"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, createSession, destroySession, verifyPassword, viewerFor } from "@/lib/auth";
import { homeFor } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { allow } from "@/lib/rateLimit";

export async function login(_: unknown, fd: FormData): Promise<{ error?: string }> {
  const username = String(fd.get("username") ?? "").trim().toLowerCase();
  const password = String(fd.get("password") ?? "");
  const ip = await clientIp();
  if (!allow(`login:${ip}`, 10, 10 * 60_000) || !allow(`login-u:${username}`, 8, 10 * 60_000)) return { error: "Too many attempts. Wait 10 minutes." };
  const [u] = await db.select().from(schema.users).where(eq(schema.users.username, username));
  if (!u || u.status !== "active" || !(await verifyPassword(u.passwordHash, password))) {
    await audit(u?.id ?? null, "login_failed", "user", username, null, ip);
    return { error: "Wrong username or password." };
  }
  await createSession(u.id);
  await audit(u.id, "login", "user", u.id, null, ip);
  const next = String(fd.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : homeFor(await viewerFor(u)));
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
