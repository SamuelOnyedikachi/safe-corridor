/**
 * "I left something": a masked relay between a rider and the driver their ride was matched to. Opened from My rides
 * within 72 h of the ride (rate limited), logged, and reportable for abuse. Neither side sees the other's phone number
 * unless the driver chooses to share theirs. The driver's operator (and the platform) can see reports for their vehicles.
 */
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { tenantIdsWith } from "@/lib/permissions";
import { decrypt, encrypt } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { notify, notifyMany } from "@/lib/notifications";
import { allowShared } from "@/lib/rateLimit";
import { firstName, LOST_WINDOW_MS } from "@/lib/movement/server";

export { LOST_STATUS } from "./lostItems.labels";
export const OPERATOR_ROLES = ["owner_admin", "control_operator", "park_manager"] as const;
const THREAD_DAYS = 14;

export type LostRole = "reporter" | "driver" | "operator";

export async function createLostReport(userId: string, segmentId: string, input: { item: string; details?: string | null; photoId?: string | null }, ip: string | null): Promise<{ id: string } | { error: string }> {
  const item = input.item.trim().slice(0, 120), details = (input.details ?? "").trim().slice(0, 600) || null;
  if (item.length < 2) return { error: "Say what you left." };
  const [s] = await db.select().from(schema.movementSegments).where(and(eq(schema.movementSegments.id, segmentId), eq(schema.movementSegments.userId, userId)));
  if (!s || !s.driverUserId || s.matchStatus === "dismissed" || !s.matchStatus) return { error: "This ride has no matched driver." };
  if (Date.now() - s.endedAt.getTime() > LOST_WINDOW_MS) return { error: "Contact closes 72 hours after the ride." };
  const [dup] = await db.select({ id: schema.lostItemReports.id }).from(schema.lostItemReports).where(and(eq(schema.lostItemReports.segmentId, segmentId), eq(schema.lostItemReports.reporterUserId, userId)));
  if (dup) return { id: dup.id };
  // A driver who reported this rider for abuse is not contacted again by them (30 days).
  const [blocked] = await db.select({ id: schema.lostItemReports.id }).from(schema.lostItemReports)
    .where(and(eq(schema.lostItemReports.reporterUserId, userId), eq(schema.lostItemReports.driverUserId, s.driverUserId), eq(schema.lostItemReports.status, "reported"), gte(schema.lostItemReports.abuseAt, new Date(Date.now() - 30 * 86_400_000))));
  if (blocked) return { error: "You cannot contact this driver." };
  if (!(await allowShared(`lost:${userId}`, 3, 86_400_000))) return { error: "Too many requests today. Try again tomorrow." };
  let photoId: string | null = null;
  if (input.photoId) {
    const [a] = await db.select({ id: schema.messageAttachments.id }).from(schema.messageAttachments)
      .where(and(eq(schema.messageAttachments.id, input.photoId), eq(schema.messageAttachments.uploaderUserId, userId), sql`${schema.messageAttachments.threadId} is null`));
    photoId = a?.id ?? null;
  }
  const [veh] = s.vehicleId ? await db.select({ tenantId: schema.vehicles.tenantId }).from(schema.vehicles).where(eq(schema.vehicles.id, s.vehicleId)) : [];
  const [row] = await db.insert(schema.lostItemReports).values({ segmentId, reporterUserId: userId, driverUserId: s.driverUserId, vehicleId: s.vehicleId, tenantId: veh?.tenantId ?? null, rideAt: s.endedAt, item, details, photoId }).returning({ id: schema.lostItemReports.id });
  if (photoId) await db.update(schema.messageAttachments).set({ threadId: row.id }).where(eq(schema.messageAttachments.id, photoId));
  await db.insert(schema.lostItemMessages).values({ reportId: row.id, fromUserId: userId, kind: "text", bodyEnc: encrypt(details ? `${item}. ${details}` : item) });
  await notify(s.driverUserId, "Left item request", `A rider thinks they left: ${item}`, { href: `/rides/lost/${row.id}`, kind: "lost_item" });
  try { const { pushWake } = await import("@/lib/webpush"); void pushWake(s.driverUserId, 3600).catch(() => 0); } catch { /* push optional */ }
  await audit(userId, "lost_item_create", "lost_item", row.id, null, ip);
  return { id: row.id };
}

export async function lostRole(v: Viewer, id: string): Promise<{ role: LostRole; r: typeof schema.lostItemReports.$inferSelect } | null> {
  const [r] = await db.select().from(schema.lostItemReports).where(eq(schema.lostItemReports.id, id));
  if (!r) return null;
  if (r.reporterUserId === v.user.id) return { role: "reporter", r };
  if (r.driverUserId === v.user.id) return { role: "driver", r };
  if (v.isSuperAdmin || (r.tenantId && tenantIdsWith(v, [...OPERATOR_ROLES]).includes(r.tenantId))) return { role: "operator", r };
  return null;
}

export type LostThread = {
  id: string; role: LostRole; status: string; item: string; rideAt: string; createdAt: string; open: boolean; hasPhoto: boolean;
  reporterFirst: string; driverFirst: string; plate: string | null; vehicle: string | null; operator: string | null; from: string | null; to: string | null;
  abuse: { by: "reporter" | "driver"; reason: string | null } | null;
  messages: { id: string; mine: boolean; who: string; kind: string; body: string; at: string }[];
};

export async function lostThread(v: Viewer, id: string): Promise<LostThread | null> {
  const a = await lostRole(v, id);
  if (!a) return null;
  const { r, role } = a;
  const users = await db.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, [r.reporterUserId, r.driverUserId]));
  const nameOf = (uid: string | null) => firstName(users.find((u) => u.id === uid)?.name);
  const [veh] = r.vehicleId ? await db.select({ plate: schema.vehicles.plate, model: schema.vehicles.model, color: schema.vehicles.color, op: schema.tenants.name }).from(schema.vehicles).leftJoin(schema.tenants, eq(schema.tenants.id, schema.vehicles.tenantId)).where(eq(schema.vehicles.id, r.vehicleId)) : [];
  const [seg] = r.segmentId ? await db.select({ from: schema.movementSegments.startPlace, to: schema.movementSegments.endPlace }).from(schema.movementSegments).where(eq(schema.movementSegments.id, r.segmentId)) : [];
  const msgs = await db.select().from(schema.lostItemMessages).where(eq(schema.lostItemMessages.reportId, id)).orderBy(asc(schema.lostItemMessages.createdAt));
  if (role === "operator") await audit(v.user.id, "lost_item_view", "lost_item", id, null, null);
  return {
    id, role, status: r.status, item: r.item, rideAt: r.rideAt.toISOString(), createdAt: r.createdAt.toISOString(), hasPhoto: !!r.photoId,
    open: !["closed", "returned", "reported"].includes(r.status) && Date.now() - r.createdAt.getTime() < THREAD_DAYS * 86_400_000,
    reporterFirst: nameOf(r.reporterUserId), driverFirst: nameOf(r.driverUserId), plate: veh?.plate ?? null, vehicle: [veh?.color, veh?.model].filter(Boolean).join(" ") || null,
    operator: veh?.op && veh.op !== "Private travellers" ? veh.op : null, from: seg?.from ?? null, to: seg?.to ?? null,
    abuse: r.abuseAt ? { by: r.abuseBy === r.reporterUserId ? "reporter" : "driver", reason: role === "operator" ? r.abuseReason : null } : null,
    messages: msgs.map((m) => {
      let body = "";
      try { body = decrypt(m.bodyEnc); } catch { body = ""; }
      // A shared number is for the rider only; the operator sees that it was shared, not the number.
      if (m.kind === "phone" && role === "operator") body = "Number shared with the rider";
      return { id: m.id, mine: m.fromUserId === v.user.id, who: m.fromUserId === r.reporterUserId ? nameOf(r.reporterUserId) : m.fromUserId === r.driverUserId ? nameOf(r.driverUserId) : "Safe Corridor", kind: m.kind, body, at: m.createdAt.toISOString() };
    }),
  };
}

async function guardOpen(v: Viewer, id: string, roles: LostRole[]) {
  const a = await lostRole(v, id);
  if (!a || !roles.includes(a.role)) return { error: "Not found." } as const;
  if (["closed", "returned", "reported"].includes(a.r.status) || Date.now() - a.r.createdAt.getTime() > THREAD_DAYS * 86_400_000) return { error: "This request is closed." } as const;
  return a;
}
const other = (a: { role: LostRole; r: typeof schema.lostItemReports.$inferSelect }) => (a.role === "reporter" ? a.r.driverUserId : a.r.reporterUserId);

export async function postLostMessage(v: Viewer, id: string, body: string) {
  const text = body.trim().slice(0, 600);
  if (!text) return { error: "Write a message." };
  const a = await guardOpen(v, id, ["reporter", "driver"]);
  if ("error" in a) return a;
  if (!(await allowShared(`lostmsg:${v.user.id}`, 30, 3_600_000))) return { error: "Too many messages. Try again later." };
  // Numbers typed into the relay are masked; only the driver's explicit share reveals one.
  const masked = text.replace(/(\+?\d[\d\s-]{7,}\d)/g, (m) => (m.replace(/\D/g, "").length >= 10 ? "••• (use Share my number)" : m));
  await db.insert(schema.lostItemMessages).values({ reportId: id, fromUserId: v.user.id, kind: "text", bodyEnc: encrypt(masked) });
  const patch = a.role === "driver" && a.r.status === "open" ? { status: "replied" } : {};
  await db.update(schema.lostItemReports).set({ ...patch, updatedAt: new Date() }).where(eq(schema.lostItemReports.id, id));
  await notify(other(a), "Left item", masked.slice(0, 90), { href: `/rides/lost/${id}`, kind: "lost_item" });
  return { ok: true as const };
}

export async function shareDriverPhone(v: Viewer, id: string) {
  const a = await guardOpen(v, id, ["driver"]);
  if ("error" in a) return a;
  const phone = v.user.phone;
  if (!phone) return { error: "No phone number on your account." };
  await db.insert(schema.lostItemMessages).values({ reportId: id, fromUserId: v.user.id, kind: "phone", bodyEnc: encrypt(phone) });
  await db.update(schema.lostItemReports).set({ phoneSharedAt: new Date(), status: a.r.status === "open" ? "replied" : a.r.status, updatedAt: new Date() }).where(eq(schema.lostItemReports.id, id));
  await audit(v.user.id, "lost_item_phone_share", "lost_item", id, null, null);
  await notify(a.r.reporterUserId, "Left item", "The driver shared their number.", { href: `/rides/lost/${id}`, kind: "lost_item" });
  return { ok: true as const };
}

export async function setLostStatus(v: Viewer, id: string, status: "handover" | "returned" | "closed", note?: string | null) {
  const a = await guardOpen(v, id, ["reporter", "driver"]);
  if ("error" in a) return a;
  if (status === "handover" && a.role !== "driver") return { error: "Only the driver can arrange a handover." };
  const text = status === "handover" ? `Handover: ${(note ?? "").trim().slice(0, 300) || "the driver will arrange it here"}` : status === "returned" ? "Item returned" : "Request closed";
  await db.insert(schema.lostItemMessages).values({ reportId: id, fromUserId: v.user.id, kind: status === "handover" ? "handover" : "status", bodyEnc: encrypt(text) });
  await db.update(schema.lostItemReports).set({ status, updatedAt: new Date() }).where(eq(schema.lostItemReports.id, id));
  await audit(v.user.id, `lost_item_${status}`, "lost_item", id, null, null);
  await notify(other(a), "Left item", text.slice(0, 90), { href: `/rides/lost/${id}`, kind: "lost_item" });
  return { ok: true as const };
}

/** Either side can report misuse. The thread closes and the operator (or platform) is told. */
export async function reportLostAbuse(v: Viewer, id: string, reason: string) {
  const a = await lostRole(v, id);
  if (!a || a.role === "operator") return { error: "Not found." };
  if (a.r.abuseAt) return { ok: true as const };
  await db.update(schema.lostItemReports).set({ status: "reported", abuseBy: v.user.id, abuseReason: reason.trim().slice(0, 300) || null, abuseAt: new Date(), updatedAt: new Date() }).where(eq(schema.lostItemReports.id, id));
  await audit(v.user.id, "lost_item_abuse", "lost_item", id, reason.trim().slice(0, 120) || null, null);
  const staff = a.r.tenantId ? await db.select({ u: schema.memberships.userId }).from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, a.r.tenantId), inArray(schema.memberships.role, ["owner_admin", "control_operator"]))) : [];
  const admins = staff.length ? [] : await db.select({ u: schema.users.id }).from(schema.users).where(eq(schema.users.isSuperAdmin, true));
  await notifyMany([...staff, ...admins].map((x) => x.u), "Left item reported", `A lost-item request was reported (${a.r.item.slice(0, 40)}).`, { href: `/rides/lost/${id}`, kind: "lost_item" });
  return { ok: true as const };
}

export type LostRow = { id: string; item: string; status: string; createdAt: string; rideAt: string; plate: string | null; reporterFirst: string; driverFirst: string; abuse: boolean };

async function rows(where: ReturnType<typeof and>, limit: number): Promise<LostRow[]> {
  const rep = sql`(select display_name from users u where u.id = ${schema.lostItemReports.reporterUserId})`;
  const drv = sql`(select display_name from users u where u.id = ${schema.lostItemReports.driverUserId})`;
  const list = await db.select({ r: schema.lostItemReports, plate: schema.vehicles.plate, rep: sql<string>`${rep}`, drv: sql<string>`${drv}` })
    .from(schema.lostItemReports).leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.lostItemReports.vehicleId))
    .where(where).orderBy(desc(schema.lostItemReports.createdAt)).limit(limit);
  return list.map(({ r, plate, rep: a, drv: b }) => ({ id: r.id, item: r.item, status: r.status, createdAt: r.createdAt.toISOString(), rideAt: r.rideAt.toISOString(), plate: plate ?? null, reporterFirst: firstName(a), driverFirst: firstName(b), abuse: !!r.abuseAt }));
}

export const lostForDriver = (userId: string, limit = 20) => rows(and(eq(schema.lostItemReports.driverUserId, userId)), limit);

/** Reports for vehicles in organisations where I am an operator (all for the platform). */
export async function lostForOperator(v: Viewer, limit = 200): Promise<LostRow[]> {
  if (v.isSuperAdmin) return rows(and(sql`true`), limit);
  const ids = tenantIdsWith(v, [...OPERATOR_ROLES]);
  if (!ids.length) return [];
  return rows(and(inArray(schema.lostItemReports.tenantId, ids)), limit);
}

export const canSeeLostItems = (v: Viewer) => v.isSuperAdmin || tenantIdsWith(v, [...OPERATOR_ROLES]).length > 0;
