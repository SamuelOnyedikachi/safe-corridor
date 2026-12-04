import { randomUUID } from "crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { isCentral, tenantIdsWith, OPERATOR_ROLES } from "./permissions";
import { appendEvent } from "./incidents";
import { enqueue } from "./sms";
import { audit } from "./audit";
import { lagosDate } from "./schedules";
import { publishLive } from "./bus";
import { attachToThread } from "./messageFiles";
import type { MessageAttachmentMeta } from "@/db/schema";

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
  sms?: boolean; ip?: string | null; threadId?: string | null; attachmentIds?: string[];
}) {
  const body = input.body.trim().slice(0, 1000);
  if (body.length < 1 && !input.attachmentIds?.length) return { error: "Write a message." };
  if (!canMessageTenant(input.viewer, input.tenantId)) return { error: "Not allowed." };
  const target = input.scope === "driver" ? input.toDriverId : input.scope === "route" ? input.routeId : input.tenantId;
  const to = await driverIdsFor(input.tenantId, input.scope, target);
  if (!to.length) return { error: "No drivers to send to." };
  let threadId: string = randomUUID();
  if (input.threadId) {
    // Continuing a conversation: only a thread of this operator that the sender may see.
    const [t] = await db.select({ tenantId: schema.messages.tenantId }).from(schema.messages).where(eq(schema.messages.threadId, input.threadId)).limit(1);
    if (!t || t.tenantId !== input.tenantId) return { error: "Conversation not found." };
    threadId = input.threadId;
  }
  let attachments: MessageAttachmentMeta[] = [];
  if (input.attachmentIds?.length) {
    const a = await attachToThread(input.viewer.user.id, input.attachmentIds, threadId, input.tenantId);
    if ("error" in a) return { error: a.error };
    attachments = a.metas;
  }
  const rows = to.map((toUserId) => ({
    threadId, tenantId: input.tenantId, tripId: input.tripId ?? null, incidentId: input.incidentId ?? null,
    fromUserId: input.viewer.user.id, toUserId, scope: input.scope, routeId: input.routeId ?? null, body: body || "(attachment)", attachments,
  }));
  const inserted = await db.insert(schema.messages).values(rows).returning();
  await publishLive("message", { to, from: input.viewer.user.id, threadId }).catch(() => {});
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

export async function replyAsDriver(driverUserId: string, body: string, replyToId?: string | null, incidentId?: string | null, attachmentIds?: string[]) {
  const text = body.trim().slice(0, 1000);
  if (text.length < 1 && !attachmentIds?.length) return { error: "Write a reply." };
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
  let attachments: MessageAttachmentMeta[] = [];
  if (attachmentIds?.length) {
    const a = await attachToThread(driverUserId, attachmentIds, threadId, drv.tenantId);
    if ("error" in a) return { error: a.error };
    attachments = a.metas;
  }
  const [row] = await db.insert(schema.messages).values({
    threadId, tenantId: drv.tenantId, tripId, incidentId: incId, fromUserId: driverUserId, toUserId, scope: "driver", routeId, body: text || "(attachment)", attachments,
  }).returning();
  await publishLive("message", { to: [toUserId], from: driverUserId, threadId }).catch(() => {});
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


/* ---------------- Messages hub (top bar drawer) ---------------- */

export const isDriver = (v: Viewer) => v.memberships.some((m) => m.role === "driver");
/** Operators a staff member may message (null = every operator: super admin and central room). */
export function messageTenantIds(v: Viewer): string[] | null {
  if (v.isSuperAdmin || isCentral(v)) return null;
  return tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]);
}
/** Who gets the messages icon in the top bar: anyone who may send driver messages, and drivers themselves. */
export function canUseMessages(v: Viewer | null): boolean {
  if (!v || v.user.accountType === "passenger") return false;
  const ids = messageTenantIds(v);
  return ids === null || ids.length > 0 || isDriver(v);
}

export type ThreadSummary = { threadId: string; tenantId: string; tenant: string; with: string; last: string; lastAt: string; unread: number; incidentId: string | null; tripId: string | null; attachments: number };

/** Conversations I am part of (sent or received), newest first, with my unread count per thread. */
export async function threadsFor(v: Viewer, limit = 40): Promise<ThreadSummary[]> {
  const me = v.user.id;
  const rows = await db.execute<{ thread_id: string; tenant_id: string; tenant: string; body: string; at: Date; unread: number; with_name: string | null; incident_id: string | null; trip_id: string | null; files: number; n_to: number }>(sql`
    with mine as (
      select * from messages where from_user_id = ${me} or to_user_id = ${me}
    ), last as (
      select distinct on (thread_id) thread_id, tenant_id, body, created_at, from_user_id, to_user_id, incident_id, trip_id, jsonb_array_length(attachments) as files
      from mine order by thread_id, created_at desc
    )
    select l.thread_id, l.tenant_id, t.name as tenant, l.body, l.created_at as at, l.incident_id, l.trip_id, l.files,
      (select count(*)::int from mine m where m.thread_id = l.thread_id and m.to_user_id = ${me} and m.read_at is null) as unread,
      (select count(distinct to_user_id)::int from mine m where m.thread_id = l.thread_id and m.from_user_id = ${me}) as n_to,
      (select string_agg(distinct u.display_name, ', ') from mine m join users u on u.id = case when m.from_user_id = ${me} then m.to_user_id else m.from_user_id end
         where m.thread_id = l.thread_id and u.id <> ${me}) as with_name
    from last l join tenants t on t.id = l.tenant_id
    order by l.created_at desc limit ${limit}`);
  return rows.map((r) => ({
    threadId: r.thread_id, tenantId: r.tenant_id, tenant: r.tenant, last: r.body, lastAt: new Date(r.at).toISOString(), unread: Number(r.unread),
    with: r.n_to > 3 ? `${r.n_to} drivers` : (r.with_name ?? "Control room").split(", ").slice(0, 3).join(", "), incidentId: r.incident_id, tripId: r.trip_id, attachments: Number(r.files),
  }));
}

/** May this viewer read this thread? Participants always; operator staff (not drivers) for their own operators' threads. */
export async function canReadThread(v: Viewer, threadId: string): Promise<{ ok: boolean; tenantId: string | null }> {
  const rows = await db.select({ tenantId: schema.messages.tenantId, from: schema.messages.fromUserId, to: schema.messages.toUserId }).from(schema.messages).where(eq(schema.messages.threadId, threadId));
  if (!rows.length) return { ok: false, tenantId: null };
  const tenantId = rows[0]!.tenantId;
  if (rows.some((r) => r.from === v.user.id || r.to === v.user.id)) return { ok: true, tenantId };
  const ids = messageTenantIds(v);
  return { ok: ids === null || ids.includes(tenantId), tenantId };
}

export type ThreadMessage = { id: string; from: string; fromMe: boolean; body: string; at: string; attachments: MessageAttachmentMeta[]; recipients: number; ackRequired: boolean };

/** One conversation, oldest first. A message sent to several drivers is shown once, with the recipient count. Marks my copies read. */
export async function threadMessages(v: Viewer, threadId: string): Promise<{ messages: ThreadMessage[]; tenantId: string; participants: { id: string; name: string }[] } | null> {
  const can = await canReadThread(v, threadId);
  if (!can.ok || !can.tenantId) return null;
  const rows = await db.select({ m: schema.messages, fromName: schema.users.displayName }).from(schema.messages)
    .leftJoin(schema.users, eq(schema.users.id, schema.messages.fromUserId))
    .where(eq(schema.messages.threadId, threadId)).orderBy(schema.messages.createdAt).limit(500);
  const out: ThreadMessage[] = [];
  const key = new Map<string, ThreadMessage>();
  const people = new Map<string, string>();
  for (const { m, fromName } of rows) {
    if (m.fromUserId && m.fromUserId !== v.user.id) people.set(m.fromUserId, fromName ?? "");
    const k = `${m.fromUserId}|${m.createdAt.toISOString()}|${m.body}`;
    const hit = key.get(k);
    if (hit) { hit.recipients++; continue; }
    const tm: ThreadMessage = { id: m.id, from: fromName ?? "System", fromMe: m.fromUserId === v.user.id, body: m.body === "(attachment)" && m.attachments.length ? "" : m.body, at: m.createdAt.toISOString(), attachments: m.attachments ?? [], recipients: 1, ackRequired: m.ackRequired };
    key.set(k, tm); out.push(tm);
  }
  const toIds = [...new Set(rows.filter((r) => r.m.fromUserId === v.user.id).map((r) => r.m.toUserId))];
  if (toIds.length) for (const u of await db.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, toIds))) people.set(u.id, u.name);
  const mineUnread = rows.filter((r) => r.m.toUserId === v.user.id && !r.m.readAt).map((r) => r.m.id);
  if (mineUnread.length) await markRead(v.user.id, mineUnread);
  return { messages: out, tenantId: can.tenantId, participants: [...people].map(([id, name]) => ({ id, name })) };
}

/**
 * Reply inside a conversation from the messages drawer. Drivers answer the last person who wrote to them; staff answer the
 * driver(s) in the thread. Permissions are the same as for a new message.
 */
export async function replyInThread(v: Viewer, threadId: string, body: string, attachmentIds: string[] = [], ip?: string | null) {
  const can = await canReadThread(v, threadId);
  if (!can.ok || !can.tenantId) return { error: "Conversation not found." };
  const rows = await db.select().from(schema.messages).where(eq(schema.messages.threadId, threadId)).orderBy(desc(schema.messages.createdAt)).limit(200);
  if (isDriver(v) && !canMessageTenant(v, can.tenantId)) {
    const last = rows.find((r) => r.toUserId === v.user.id);
    return replyAsDriver(v.user.id, body, last?.id ?? null, last?.incidentId ?? null, attachmentIds);
  }
  const driverIds = await db.select({ id: schema.drivers.userId }).from(schema.drivers).where(eq(schema.drivers.tenantId, can.tenantId));
  const drivers = new Set(driverIds.map((d) => d.id));
  const targets = [...new Set(rows.flatMap((r) => [r.fromUserId, r.toUserId]).filter((x): x is string => !!x && drivers.has(x) && x !== v.user.id))];
  if (!targets.length) return { error: "No driver in this conversation to reply to." };
  const last = rows[0];
  if (targets.length === 1) return sendMessage({ viewer: v, tenantId: can.tenantId, scope: "driver", toDriverId: targets[0], body, threadId, attachmentIds, tripId: last?.tripId, incidentId: last?.incidentId, ip });
  // Group thread: reply to the same drivers individually but in the same conversation.
  let n = 0; let err: string | null = null;
  for (const [i, d] of targets.entries()) {
    const r = await sendMessage({ viewer: v, tenantId: can.tenantId, scope: "driver", toDriverId: d, body, threadId, attachmentIds: i === 0 ? attachmentIds : [], ip });
    if ("error" in r && r.error) err = r.error; else n++;
  }
  return n ? { ok: `Sent to ${n} driver${n === 1 ? "" : "s"}.` } : { error: err ?? "Not sent." };
}

/** Recipients a staff member may pick when starting a conversation: operators and their active drivers. */
export async function messageDirectory(v: Viewer) {
  const ids = messageTenantIds(v);
  const tenants = await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants)
    .where(and(inArray(schema.tenants.type, ["company", "park", "fleet"]), eq(schema.tenants.status, "active"), ids === null ? undefined : inArray(schema.tenants.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])))
    .orderBy(schema.tenants.name).limit(300);
  const tids = tenants.map((t) => t.id);
  const drivers = tids.length ? await db.select({ id: schema.drivers.userId, tenantId: schema.drivers.tenantId, name: schema.users.displayName }).from(schema.drivers)
    .innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(and(inArray(schema.drivers.tenantId, tids), eq(schema.users.status, "active"))).orderBy(schema.users.displayName) : [];
  const routes = tids.length ? await db.select({ id: schema.routes.id, tenantId: schema.routes.tenantId, name: schema.routes.name }).from(schema.routes).where(and(inArray(schema.routes.tenantId, tids), eq(schema.routes.active, true))).orderBy(schema.routes.name).limit(600) : [];
  return { tenants, drivers, routes };
}
