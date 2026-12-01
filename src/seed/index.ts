import { eq } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { hashPassword, superAdminUsername } from "@/lib/auth";

/** Idempotent base seed: platform tenant (central 24/7 room) and the super admin from env. Safe to run on every boot. */
export async function seedBase() {
  console.log("[seed] checking platform tenant and super admin");
  let [platform] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "platform"));
  if (!platform) [platform] = await db.insert(schema.tenants).values({ name: "Safe Corridor Central", slug: "platform", type: "platform", phone: process.env.CENTRAL_DUTY_PHONE || null }).returning();
  const username = superAdminUsername();
  const pw = process.env.SUPER_ADMIN_PASSWORD;
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.username, username));
  if (!existing) {
    if (!pw || pw.length < 10) { console.warn("[seed] SUPER_ADMIN_PASSWORD missing or under 10 chars; super admin not created"); return platform; }
    const [u] = await db.insert(schema.users).values({ username, displayName: process.env.SUPER_ADMIN_NAME || "Oluebube Ogbonnaya", passwordHash: await hashPassword(pw), isSuperAdmin: true }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId: platform.id, role: "corridor_admin" }).onConflictDoNothing();
    console.log(`[seed] super admin '${username}' created`);
  } else {
    if (!existing.isSuperAdmin) await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.id, existing.id));
    await db.insert(schema.memberships).values({ userId: existing.id, tenantId: platform.id, role: "corridor_admin" }).onConflictDoNothing();
  }
  return platform;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log("[seed] start");
  const timer = setTimeout(() => { console.error("[seed] timed out after 90s; continuing without seeding"); process.exit(1); }, 90_000);
  timer.unref();
  await seedBase();
  if ((process.env.SEED_DEMO ?? "false") === "true") { const { seedDemo } = await import("./demo"); await seedDemo(); }
  console.log("[seed] done");
  await sql.end();
}
