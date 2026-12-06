import { and, eq, ne, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { looksLikeNgPhone, toE164Ng } from "./phone";

/** Lower-case, trimmed email, or null if it is not a usable address. */
export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().toLowerCase();
  if (s.length < 3 || s.length > 160) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return null;
  return s;
}

export type LoginKind = "email" | "phone" | "username";
export type ClassifiedIdent = { kind: LoginKind; value: string };

/**
 * Classify a single sign-in identifier. Emails are lower-cased, phones become E.164
 * (+234…), usernames are lower-cased. Returns null when the value is empty or a
 * phone-shaped string that is not a valid Nigerian number.
 */
export function classifyLoginId(raw: string): ClassifiedIdent | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.includes("@")) {
    const email = normalizeEmail(s);
    return email ? { kind: "email", value: email } : null;
  }
  if (looksLikeNgPhone(s)) {
    const phone = toE164Ng(s);
    return phone ? { kind: "phone", value: phone } : null;
  }
  const username = s.toLowerCase();
  if (username.length < 2 || username.length > 80) return null;
  return { kind: "username", value: username };
}

/** Rate-limit key for one identifier (normalized), so 0803… and +234803… share a bucket. */
export function identRateKey(raw: string): string {
  return classifyLoginId(raw)?.value ?? raw.trim().toLowerCase().slice(0, 80);
}

export async function findUserByLoginId(raw: string) {
  const id = classifyLoginId(raw);
  if (!id) return null;
  const col = id.kind === "email" ? schema.users.email : id.kind === "phone" ? schema.users.phone : schema.users.username;
  const [u] = await db.select().from(schema.users).where(eq(col, id.value));
  return u ?? null;
}

export type IdentFields = { username?: string | null; email?: string | null; phone?: string | null };

/**
 * Validate and normalise username, email and phone, and ensure each is unique
 * across users (and not reused as a different field on another account).
 */
export async function checkLoginIds(fields: IdentFields, excludeUserId?: string): Promise<
  | { ok: true; username: string | null; email: string | null; phone: string | null }
  | { ok: false; error: string }
> {
  const username = fields.username != null && String(fields.username).trim() !== ""
    ? String(fields.username).trim().toLowerCase()
    : null;
  const emailRaw = fields.email != null && String(fields.email).trim() !== "" ? String(fields.email) : null;
  const phoneRaw = fields.phone != null && String(fields.phone).trim() !== "" ? String(fields.phone) : null;

  if (username) {
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) return { ok: false, error: "Username: 3–30 letters, digits, dot, dash or underscore." };
    if (looksLikeNgPhone(username) || toE164Ng(username)) return { ok: false, error: "Choose a username that is not a phone number." };
  }
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  if (emailRaw && !email) return { ok: false, error: "That is not a valid email address." };
  const phone = phoneRaw ? toE164Ng(phoneRaw) : null;
  if (phoneRaw && !phone) return { ok: false, error: "That is not a valid Nigerian phone number." };

  const notSelf = excludeUserId ? ne(schema.users.id, excludeUserId) : undefined;
  const clauses = [];
  if (username) clauses.push(or(eq(schema.users.username, username), eq(schema.users.email, username))!);
  if (email) clauses.push(or(eq(schema.users.email, email), eq(schema.users.username, email), eq(schema.users.phone, email))!);
  if (phone) clauses.push(or(eq(schema.users.phone, phone), eq(schema.users.username, phone), eq(schema.users.email, phone))!);
  if (clauses.length) {
    const [hit] = await db.select({
      id: schema.users.id,
      username: schema.users.username,
      email: schema.users.email,
      phone: schema.users.phone,
    }).from(schema.users).where(and(or(...clauses)!, notSelf)).limit(1);
    if (hit) {
      if (username && (hit.username === username || hit.email === username)) return { ok: false, error: "That username is already in use." };
      if (email && (hit.email === email || hit.username === email || hit.phone === email)) return { ok: false, error: "That email is already in use." };
      if (phone && (hit.phone === phone || hit.username === phone || hit.email === phone)) return { ok: false, error: "That phone number is already in use." };
      return { ok: false, error: "That username, email or phone number is already in use." };
    }
  }
  return { ok: true, username, email, phone };
}

/** Used by the pre-migration script; kept here so the rules stay in one place. */
export function emailKey(raw: string | null | undefined) {
  const s = (raw ?? "").trim().toLowerCase();
  return s || null;
}
