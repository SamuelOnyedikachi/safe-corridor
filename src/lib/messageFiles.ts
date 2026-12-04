import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { MessageAttachmentMeta } from "@/db/schema";
import type { Viewer } from "./auth";
import { decryptBytes, encryptBytes } from "./crypto";
import { isCentral, tenantIdsWith, OPERATOR_ROLES } from "./permissions";

/**
 * Message attachments (photos, PDFs, documents, voice notes). Stored AES-GCM encrypted in Postgres, like the other
 * sensitive files in this app (ai_images, manifest PDFs), so no extra volume is needed. Downloads go through an access check.
 */
export const ATTACH_LIMITS = { maxBytes: 10 * 1024 * 1024, maxFiles: 5, perHour: 60 } as const;
const ALLOWED: Record<string, MessageAttachmentMeta["kind"]> = {
  "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "image",
  "application/pdf": "pdf",
  "audio/webm": "audio", "audio/ogg": "audio", "audio/mp4": "audio", "audio/mpeg": "audio", "audio/wav": "audio", "audio/x-wav": "audio", "audio/aac": "audio",
  "text/plain": "file", "text/csv": "file",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "file",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "file",
  "application/msword": "file", "application/vnd.ms-excel": "file",
};
export const ALLOWED_MIME = Object.keys(ALLOWED);

/** Checks the declared type against the first bytes, so a renamed executable can't pose as a photo or PDF. */
function sniffOk(mime: string, b: Buffer): boolean {
  const starts = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (mime === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (mime === "image/png") return starts(0x89, 0x50, 0x4e, 0x47);
  if (mime === "image/gif") return b.subarray(0, 4).toString("latin1") === "GIF8";
  if (mime === "image/webp") return b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
  if (mime === "application/pdf") return b.subarray(0, 5).toString("latin1") === "%PDF-";
  if (mime === "audio/webm") return starts(0x1a, 0x45, 0xdf, 0xa3);
  if (mime === "audio/ogg") return b.subarray(0, 4).toString("latin1") === "OggS";
  if (mime.startsWith("text/")) return !b.subarray(0, 2048).includes(0);
  return true;
}

export function cleanName(name: string): string {
  const n = name.replace(/[\\/\u0000-\u001f"<>|:*?]+/g, "_").replace(/\s+/g, " ").trim().slice(-120);
  return n || "file";
}

/** Pure validation of an upload (type, size, content). */
export function checkUpload(f: { name: string; mime: string; bytes: Buffer }): { ok: true; kind: MessageAttachmentMeta["kind"]; mime: string } | { ok: false; error: string } {
  const mime = (f.mime || "").toLowerCase().split(";")[0]!.trim();
  const kind = ALLOWED[mime];
  if (!kind) return { ok: false, error: "That file type is not allowed. Send a photo, PDF, voice note or office document." };
  if (f.bytes.length === 0) return { ok: false, error: "The file is empty." };
  if (f.bytes.length > ATTACH_LIMITS.maxBytes) return { ok: false, error: `The file is larger than ${ATTACH_LIMITS.maxBytes / 1024 / 1024} MB.` };
  if (!sniffOk(mime, f.bytes)) return { ok: false, error: "The file content does not match its type." };
  return { ok: true, kind, mime };
}

export async function saveUpload(userId: string, f: { name: string; mime: string; bytes: Buffer }): Promise<{ meta: MessageAttachmentMeta } | { error: string }> {
  const c = checkUpload(f);
  if (!c.ok) return { error: c.error };
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.messageAttachments)
    .where(and(eq(schema.messageAttachments.uploaderUserId, userId), gt(schema.messageAttachments.createdAt, new Date(Date.now() - 3_600_000))));
  if (n >= ATTACH_LIMITS.perHour) return { error: "Too many uploads in the last hour. Try again later." };
  const name = cleanName(f.name);
  const [row] = await db.insert(schema.messageAttachments).values({ uploaderUserId: userId, name, mime: c.mime, size: f.bytes.length, kind: c.kind, dataEnc: encryptBytes(f.bytes) }).returning({ id: schema.messageAttachments.id });
  return { meta: { id: row.id, name, mime: c.mime, size: f.bytes.length, kind: c.kind } };
}

/** Links my own, not yet sent uploads (last 24 h) to a thread. Any id that is not mine or already used fails the whole send. */
export async function attachToThread(userId: string, ids: string[], threadId: string, tenantId: string): Promise<{ metas: MessageAttachmentMeta[] } | { error: string }> {
  const uniq = [...new Set(ids)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!uniq.length) return { metas: [] };
  if (uniq.length > ATTACH_LIMITS.maxFiles) return { error: `Attach at most ${ATTACH_LIMITS.maxFiles} files.` };
  const rows = await db.select({ id: schema.messageAttachments.id, name: schema.messageAttachments.name, mime: schema.messageAttachments.mime, size: schema.messageAttachments.size, kind: schema.messageAttachments.kind })
    .from(schema.messageAttachments)
    .where(and(inArray(schema.messageAttachments.id, uniq), eq(schema.messageAttachments.uploaderUserId, userId), isNull(schema.messageAttachments.threadId), gt(schema.messageAttachments.createdAt, new Date(Date.now() - 86_400_000))));
  if (rows.length !== uniq.length) return { error: "An attachment has expired or was already sent. Attach it again." };
  await db.update(schema.messageAttachments).set({ threadId, tenantId }).where(inArray(schema.messageAttachments.id, uniq));
  return { metas: rows.map((r) => ({ id: r.id, name: r.name, mime: r.mime, size: r.size, kind: r.kind as MessageAttachmentMeta["kind"] })) };
}

/**
 * Who may download: the uploader; anyone who sent or received a message carrying it; operator staff (not drivers) of the
 * thread's operator; super admin and the central room. Unsent uploads are visible to the uploader only.
 */
export async function canDownload(v: Viewer, attId: string): Promise<typeof schema.messageAttachments.$inferSelect | null> {
  if (!/^[0-9a-f-]{36}$/i.test(attId)) return null;
  const [a] = await db.select().from(schema.messageAttachments).where(eq(schema.messageAttachments.id, attId));
  if (!a) return null;
  if (a.uploaderUserId === v.user.id) return a;
  if (!a.threadId || !a.tenantId) return null;
  const [mine] = await db.select({ id: schema.messages.id }).from(schema.messages)
    .where(and(eq(schema.messages.threadId, a.threadId), sql`(${schema.messages.fromUserId} = ${v.user.id} or ${schema.messages.toUserId} = ${v.user.id})`, sql`${schema.messages.attachments} @> ${JSON.stringify([{ id: a.id }])}::jsonb`)).limit(1);
  if (mine) return a;
  if (v.isSuperAdmin || isCentral(v)) return a;
  if (tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]).includes(a.tenantId)) return a;
  return null;
}

export const readBytes = (a: { dataEnc: Buffer }) => decryptBytes(a.dataEnc);
