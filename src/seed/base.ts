import { eq } from "drizzle-orm";
import { db as defaultDb, schema } from "@/db";
import { hashPassword, superAdminUsername } from "@/lib/auth";

type Db = typeof defaultDb;
const step = (m: string) => console.log(`[seed] ${m}`);

/** Idempotent base seed: platform tenant (central 24/7 room) and the super admin from env. Safe to run on every boot, from the CLI or the web server. */
export async function seedBase(db: Db = defaultDb) {
  step("checking platform tenant");
  let [platform] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "platform"));
  if (!platform) { [platform] = await db.insert(schema.tenants).values({ name: "Safe Corridor Central", slug: "platform", type: "platform", phone: process.env.CENTRAL_DUTY_PHONE || null }).onConflictDoNothing().returning(); step("platform tenant created"); }
  if (!platform) [platform] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "platform"));
  const username = superAdminUsername();
  const pw = process.env.SUPER_ADMIN_PASSWORD;
  step(`checking super admin '${username}'`);
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.username, username));
  if (!existing) {
    if (!pw || pw.length < 10) { console.warn("[seed] SUPER_ADMIN_PASSWORD missing or under 10 chars; super admin not created"); return platform; }
    const [u] = await db.insert(schema.users).values({ username, displayName: process.env.SUPER_ADMIN_NAME || "Oluebube Ogbonnaya", passwordHash: await hashPassword(pw), isSuperAdmin: true }).onConflictDoNothing().returning();
    if (u) { await db.insert(schema.memberships).values({ userId: u.id, tenantId: platform.id, role: "corridor_admin" }).onConflictDoNothing(); step(`super admin '${username}' created`); }
  } else {
    if (!existing.isSuperAdmin) await db.update(schema.users).set({ isSuperAdmin: true }).where(eq(schema.users.id, existing.id));
    step("ensuring super admin membership");
    await db.insert(schema.memberships).values({ userId: existing.id, tenantId: platform.id, role: "corridor_admin" }).onConflictDoNothing();
  }
  return platform;
}
