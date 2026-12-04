import { randomUUID } from "crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { isCentral, tenantIdsWith, OPERATOR_ROLES } from "./permissions";
import { appendEvent } from "./incidents";
import { enqueue } from "./sms";
import { audit } from "./audit";
import { lagosDate } from "./schedules";

export type MessageScope = "driver" | "route" | "operator";

export function canMessageTenant(v: Viewer, tenantId: string) {
  if (v.isSuperAdmin || isCentral(v)) return true;
  return tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]).includes(tenantId);
}

async function driverIdsFor(tenantId: string, scope: MessageScope, targetId?: string | null): Promise<string[]> {
  if (scope === "driver") {
    if (!targetId) return [];
    const [d] = await db.select({ id: schema.drivers.userId }).from(schema.drivers)
      .innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId))
      .where(and(eq(schema.drivers.userId, targetId), eq(schema.drivers.tenantId, tenantId), eq(schema.users.status, "active")));
    return d ? [d.id] : [];
  }
  if (scope === "route") {
    if (!targetId) return [];
    const today = lagosDate(new Date());
    const rows = await db.select({ id: schema.trips.driverUserId }).from(schema.trips)
      .where(and(eq(schema.trips.tenantId, tenantId), eq(schema.trips.routeId, targetId), inArray(schema.trips.status, ["scheduled", "boarding", "departed"]), sql`(${schema.trips.serviceDate} = ${today} or ${schema.trips.serviceDate} is null)`));
    const ids = [...new Set(rows.map((r) => r.id).filter(Boolean) as string[])];
    if (ids.length) return ids;
    // Fallback: any active driver of the operator (so a message still goes out when no trip is running).
  }
  const all = await db.select({ id: schema.drivers.userId }).from(schema.drivers)
    .innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId))
    .where(and(eq(schema.drivers.tenantId, tenantId), eq(schema.users.status, "active")));
  return all.map((d) => d.id);
}

export async function sendMessage(input: {
  viewer: Viewer; tenantId: string; scope: MessageScope; body: string;
  toDriverId?: string | null; routeId?: string | null; tripId?: string | null; incidentId?: string | null;
  sms?: boolean; ip?: string | null;
}) {
  const body = input.body.trim().slice(0, 1000);
  if (body.length < 1) return { error: "Write a message." };
  if (!canMessageTenant(input.viewer, input.tenantId)) return { error: "Not allowed." };
  const target = input.scope === "driver" ? input.toDriverId : input.scope === "route" ? input.routeId : input.tenantId;
  const to = await driverIdsFor(input.tenantId, input.scope, target);
  if (!to.length) return { error: "No drivers to send to." };
  const threadId = randomUUID();
  const rows = to.map((toUserId) => ({
    threadId, tenantId: input.tenantId, tripId: input.tripId ?? null, incidentId: input.incidentId ?? null,
    fromUserId: input.viewer.user.id, toUserId, scope: input.scope, routeId: input.routeId ?? null, body,
  }));
  const inserted = await db.insert(schema.messages).values(rows).returning();
  if (input.sms) {
    const drivers = await db.select({ id: schema.users.id, phone: schema.users.phone, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, to));
    for (const d of drivers) {
      if (!d.phone) continue;
      await enqueue({ to: d.phone, purpose: "driver_message", body: `Safe Corridor: ${body}`, incidentId: input.incidentId ?? undefined });
      await db.update(schema.messages).set({ smsAt: new Date() }).where(and(eq(schema.messages.threadId, threadId), eq(schema.messages.toUserId, d.id)));
    }
  }
  if (input.incidentId) await appendEvent(input.incidentId, "message", input.viewer.user.id, body, { scope: input.scope, recipients: to.length, sms: !!input.sms });
  await audit(input.viewer.user.id, "message_send", "message", threadId, `${input.scope} ×${to.length}`, input.ip);
  return { ok: `Sent to ${to.length} driver${to.length === 1 ? "" : "s"}.`, threadId, ids: inserted.map((r) => r.id) };
}

export async function replyAsDriver(driverUserId: string, body: string, replyToId?: string | null, incidentId?: string | null) {
  const text = body.trim().slice(0, 1000);
  if (text.length < 1) return { error: "Write a reply." };
  const [drv] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, driverUserId));
  if (!drv) return { error: "Not a driver." };
  let threadId: string = randomUUID(), toUserId: string | null = null, tripId: string | null = null, incId = incidentId ?? null, routeId: string | null = null;
  if (replyToId) {
    const [orig] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, replyToId), eq(schema.messages.toUserId, driverUserId)));
    if (orig) { threadId = orig.threadId; toUserId = orig.fromUserId; tripId = orig.tripId; incId = incId ?? orig.incidentId; routeId = orig.routeId; }
  }
  if (!toUserId) {
    // Default: first control operator of the operator, else the operator admin.
    const [staff] = await db.select({ id: schema.users.id }).from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.memberships.tenantId, drv.tenantId), inArray(schema.memberships.role, ["control_operator", "owner_admin"]), eq(schema.users.status, "active")));
    toUserId = staff?.id ?? driverUserId;
  }
  const [row] = await db.insert(schema.messages).values({
    threadId, tenantId: drv.tenantId, tripId, incidentId: incId, fromUserId: driverUserId, toUserId, scope: "driver", routeId, body: text,
  }).returning();
  if (incId) await appendEvent(incId, "message", driverUserId, text, { from: "driver" });
  return { ok: "Reply sent.", id: row.id };
}

/** Marks ordinary messages read. Alerts that need an acknowledgement stay unread until the driver taps Acknowledge. */
export async function markRead(userId: string, ids?: string[]) {
  const where = ids?.length
    ? and(eq(schema.messages.toUserId, userId), inArray(schema.messages.id, ids), isNull(schema.messages.readAt), eq(schema.messages.ackRequired, false))
    : and(eq(schema.messages.toUserId, userId), isNull(schema.messages.readAt), eq(schema.messages.ackRequired, false));
  const r = await db.update(schema.messages).set({ readAt: new Date() }).where(where).returning({ id: schema.messages.id });
  return r.length;
}

export async function inboxFor(userId: string, limit = 50) {
  return db.select({
    m: schema.messages, fromName: schema.users.displayName,
  }).from(schema.messages)
    .leftJoin(schema.users, eq(schema.users.id, schema.messages.fromUserId))
    .where(or(eq(schema.messages.toUserId, userId), eq(schema.messages.fromUserId, userId)))
    .orderBy(desc(schema.messages.createdAt)).limit(limit);
}

export async function staffInbox(v: Viewer, tenantId?: string, limit = 40) {
  const ids = v.isSuperAdmin || isCentral(v) ? null : tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]);
  const where = [
    tenantId ? eq(schema.messages.tenantId, tenantId) : undefined,
    ids ? inArray(schema.messages.tenantId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : undefined,
  ];
  return db.select({
    m: schema.messages, fromName: schema.users.displayName, toName: sql<string>`(select display_name from users u where u.id = ${schema.messages.toUserId})`,
  }).from(schema.messages)
    .leftJoin(schema.users, eq(schema.users.id, schema.messages.fromUserId))
    .where(and(...where.filter(Boolean))).orderBy(desc(schema.messages.createdAt)).limit(limit);
}

export async function unreadFor(userId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.messages)
    .where(and(eq(schema.messages.toUserId, userId), isNull(schema.messages.readAt)));
  return r?.n ?? 0;
}

/** Driver taps Acknowledge on an alert banner. Recorded on the incident timeline. */
export async function ackMessage(userId: string, id: string) {
  const [m] = await db.update(schema.messages).set({ ackedAt: new Date(), readAt: new Date() })
    .where(and(eq(schema.messages.id, id), eq(schema.messages.toUserId, userId), isNull(schema.messages.ackedAt))).returning();
  if (!m) return { ok: "Already acknowledged." };
  if (m.incidentId) await appendEvent(m.incidentId, "driver_ack", userId, "Nearby driver acknowledged the alert", { messageId: m.id, tripId: m.tripId });
  return { ok: "Acknowledged." };
}

export async function pendingAlerts(userId: string) {
  return db.select().from(schema.messages).where(and(eq(schema.messages.toUserId, userId), eq(schema.messages.ackRequired, true), isNull(schema.messages.ackedAt))).orderBy(desc(schema.messages.createdAt)).limit(5);
}
