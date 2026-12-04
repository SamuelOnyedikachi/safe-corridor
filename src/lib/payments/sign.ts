import { createHmac, timingSafeEqual } from "crypto";

export const hmacSha512 = (secret: string, body: string) => createHmac("sha512", secret).update(body, "utf8").digest("hex");
/** Constant-time comparison of a hex signature header with the expected HMAC-SHA512 of the raw body. */
export function checkSha512(secret: string, rawBody: string, header: string | null | undefined): boolean {
  if (!secret || !header) return false;
  const want = Buffer.from(hmacSha512(secret, rawBody), "hex");
  const got = Buffer.from(header.trim().toLowerCase(), "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
