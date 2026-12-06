import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { hmac } from "./crypto";

/**
 * RFC 6238 TOTP (SHA-1, 6 digits, 30-second steps), the format every authenticator app supports
 * (Google Authenticator, Microsoft Authenticator, Authy, 1Password, Aegis). Built on node:crypto, no extra package.
 */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of clean) { const i = B32.indexOf(c); if (i < 0) throw new Error("Invalid base32"); value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));
export const stepAt = (ms = Date.now()) => Math.floor(ms / 30_000);

export function totpCode(secretB32: string, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

/**
 * Checks a code against the current step and one step either side (clock drift). Returns the matched step, or null.
 * A step at or before `lastStep` is refused, so a code cannot be used twice.
 */
export function verifyTotp(secretB32: string, code: string, lastStep: number | null, now = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const s = stepAt(now);
  for (const st of [s, s - 1, s + 1]) {
    if (lastStep != null && st <= lastStep) continue;
    const a = Buffer.from(totpCode(secretB32, st)), b = Buffer.from(c);
    if (timingSafeEqual(a, b)) return st;
  }
  return null;
}

export function otpauthUrl(secretB32: string, account: string, issuer = "Safe Corridor") {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Ten one-time recovery codes, e.g. "7KQ2-M9XD". Only their HMACs are stored. */
export function newRecoveryCodes(n = 10) {
  const A = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  return Array.from({ length: n }, () => { const r = randomBytes(8); let s = ""; for (let i = 0; i < 8; i++) s += A[r[i] % A.length]; return `${s.slice(0, 4)}-${s.slice(4)}`; });
}
export const recoveryHash = (code: string) => hmac(code.toUpperCase().replace(/[^0-9A-Z]/g, ""), "totp-recovery");
/** Returns the remaining hashes if `code` matches one, else null. */
export function consumeRecoveryCode(hashes: string[] | null | undefined, code: string): string[] | null {
  if (!hashes?.length) return null;
  const h = recoveryHash(code);
  const i = hashes.findIndex((x) => x.length === h.length && timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  return i < 0 ? null : hashes.filter((_, k) => k !== i);
}

// ---- pending sign-in (password OK, second step still to do) --------------------------------------
export const PENDING_COOKIE = "sc_2fa";
export type PendingSignIn = {
  userId: string;
  dest: string;
  /** Remaining user ids that still need a code after the current one (`userId`). */
  rest?: string[];
  signed?: number;
  attempted?: number;
  add?: boolean;
};

/** A signed, 5-minute token naming the user who passed the password step. It grants nothing by itself. */
export function signPending(userId: string, dest: string, extraOrNow: Omit<PendingSignIn, "userId" | "dest"> | number = {}, now = Date.now()) {
  const extra = typeof extraOrNow === "number" ? {} : extraOrNow;
  const at = typeof extraOrNow === "number" ? extraOrNow : now;
  const body = Buffer.from(JSON.stringify({
    u: userId, d: dest, e: at + 5 * 60_000,
    q: extra.rest ?? [], n: extra.signed ?? 0, m: extra.attempted ?? 1, a: extra.add ? 1 : 0,
  })).toString("base64url");
  return `${body}.${hmac(body, "2fa-pending").slice(0, 43)}`;
}
export function readPending(token: string | undefined | null, now = Date.now()): PendingSignIn | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = hmac(body, "2fa-pending").slice(0, 43);
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { u: string; d: string; e: number; q?: string[]; n?: number; m?: number; a?: number };
    if (!(p.e > now && typeof p.u === "string")) return null;
    return {
      userId: p.u,
      dest: typeof p.d === "string" ? p.d : "/",
      rest: Array.isArray(p.q) ? p.q.filter((x) => typeof x === "string") : [],
      signed: typeof p.n === "number" ? p.n : 0,
      attempted: typeof p.m === "number" ? p.m : 1,
      add: p.a === 1,
    };
  } catch { return null; }
}

/** Same-site path only: rejects "//host", "/\\host" and anything with a scheme, so a sign-in link cannot bounce people to another site. */
export function safeNext(next: unknown, fallback = "/"): string {
  const s = typeof next === "string" ? next : "";
  if (!s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\") || /[\r\n\t]/.test(s) || s.includes("\\")) return fallback;
  return s.slice(0, 500);
}
