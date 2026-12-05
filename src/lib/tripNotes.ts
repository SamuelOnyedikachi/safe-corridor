import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import type { Viewer } from "./auth";

const KINDS = ["note", "delay", "checkpoint"] as const;
export type NoteKind = (typeof KINDS)[number];
export const isNoteKind = (s: string): s is NoteKind => (KINDS as readonly string[]).includes(s);

/** Strip coordinates and plus-codes so public and family pages never leak a pinpoint from a note. */
export function sanitizeNote(raw: string): string {
  let s = raw.replace(/\s+/g, " ").trim().slice(0, 400);
  s = s.replace(/[-+]?\d{1,3}\.\d{3,},\s*[-+]?\d{1,3}\.\d{3,}/g, "[location hidden]");
  s = s.replace(/\b\d{1,3}\.\d{4,}\s*[, ]\s*\d{1,3}\.\d{4,}\b/g, "[location hidden]");
  return s;
}

export async function addTripNote(tripId: string, body: string, kind: NoteKind, author: { userId?: string | null; label: string }, ip?: string | null) {
  const text = sanitizeNote(body);
  if (text.length < 2) return { error: "Write a short update." };
  const [row] = await db.insert(schema.tripNotes).values({
    tripId, body: text, kind, authorUserId: author.userId ?? null, authorLabel: author.label.slice(0, 40),
  }).returning({ id: schema.tripNotes.id });
  await audit(author.userId ?? null, "trip_note", "trip", tripId, kind, ip ?? null);
  return { ok: true as const, id: row.id };
}

export async function notesForFamily(tripId: string) {
  const rows = await db.select().from(schema.tripNotes).where(eq(schema.tripNotes.tripId, tripId)).orderBy(asc(schema.tripNotes.createdAt)).limit(50);
  return rows.map((n) => ({ id: n.id, kind: n.kind, body: n.body, author: n.authorLabel, at: n.createdAt.toISOString() }));
}

export function noteAuthorLabel(v: Viewer): string {
  const roles = new Set(v.memberships.map((m) => m.role));
  if (roles.has("driver")) return "Driver";
  if (roles.has("park_clerk") || roles.has("park_manager") || roles.has("owner_admin")) return "Park";
  if (roles.has("control_operator") || roles.has("central_operator")) return "Control";
  return v.user.displayName.split(" ")[0] || "Staff";
}
