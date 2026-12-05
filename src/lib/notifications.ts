import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";

export async function notify(userId: string, title: string, body: string, opts?: { href?: string | null; kind?: string }) {
  const [row] = await db.insert(schema.notifications).values({
    userId, title, body, href: opts?.href ?? null, kind: opts?.kind ?? "info",
  }).returning({ id: schema.notifications.id });
  return row.id;
}

export async function notifyMany(userIds: string[], title: string, body: string, opts?: { href?: string | null; kind?: string }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return 0;
  await db.insert(schema.notifications).values(ids.map((userId) => ({
    userId, title, body, href: opts?.href ?? null, kind: opts?.kind ?? "info",
  })));
  return ids.length;
}

export async function listNotifications(userId: string, limit = 40) {
  return db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))
    .orderBy(desc(schema.notifications.createdAt)).limit(limit);
}

export async function markNotificationRead(userId: string, id: string) {
  await db.update(schema.notifications).set({ readAt: new Date() })
    .where(eq(schema.notifications.id, id));
  return { ok: true as const };
}
