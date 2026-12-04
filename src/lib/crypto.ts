import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "crypto";

function key(): Buffer {
  const hex = process.env.DATA_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("DATA_ENCRYPTION_KEY must be 64 hex characters (32 bytes)");
  return Buffer.from(hex, "hex");
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, all base64url. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decrypt(token: string | null | undefined): string {
  if (!token) return "";
  const [v, iv, tag, ct] = token.split(".");
  if (v !== "v1") throw new Error("Unknown cipher version");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

export function hmac(value: string, purpose = "lookup"): string {
  return createHmac("sha256", key()).update(purpose + ":" + value).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Signed, unguessable token for a passenger's ticket link. */
export function ticketToken(passengerId: string) { return hmac(passengerId, "ticket").slice(0, 24); }
export function checkTicketToken(passengerId: string, token: string) { return safeEqual(ticketToken(passengerId), token); }

/** AES-256-GCM for binary data (message attachments). Layout: "SC1" | iv(12) | tag(16) | ciphertext. */
export function encryptBytes(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from("SC1"), iv, c.getAuthTag(), ct]);
}
export function decryptBytes(blob: Buffer): Buffer {
  if (blob.subarray(0, 3).toString() !== "SC1") throw new Error("Unknown cipher version");
  const iv = blob.subarray(3, 15), tag = blob.subarray(15, 31), ct = blob.subarray(31);
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}
