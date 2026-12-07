/**
 * Minimal Web Push (RFC 8030 + VAPID RFC 8292) with no extra dependency: an empty, high-urgency push wakes the service
 * worker, which shows a notification from the app's own text (so no payload encryption is needed). Keys come from
 * VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url, raw P-256) or are generated once and stored encrypted in platform settings.
 */
import { createPrivateKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, encrypt } from "@/lib/crypto";

const b64u = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

type Keys = { publicKey: string; key: KeyObject };
let cached: Promise<Keys> | null = null;

function fromRaw(pub: string, priv: string): Keys {
  const p = fromB64u(pub);
  if (p.length !== 65 || p[0] !== 4) throw new Error("VAPID_PUBLIC_KEY must be a raw uncompressed P-256 key");
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: priv, x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33)) }, format: "jwk" });
  return { publicKey: pub, key };
}

async function load(): Promise<Keys> {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return fromRaw(process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const [row] = await db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, "vapid"));
  const v = row?.value as { pub?: string; privEnc?: string } | undefined;
  if (v?.pub && v.privEnc) return fromRaw(v.pub, decrypt(v.privEnc));
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const d = (privateKey.export({ format: "jwk" }) as { d: string }).d;
  const pub = b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]));
  await db.insert(schema.platformSettings).values({ key: "vapid", value: { pub, privEnc: encrypt(d) } }).onConflictDoNothing();
  const [again] = await db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, "vapid"));
  const s = again.value as { pub: string; privEnc: string };
  return fromRaw(s.pub, decrypt(s.privEnc));
}
export const vapidKeys = () => (cached ??= load().catch((e) => { cached = null; throw e; }));
export async function vapidPublicKey() { return (await vapidKeys()).publicKey; }

/** VAPID JWT for one push service origin (exported for tests). */
export function vapidJwt(audience: string, key: KeyObject, now = Date.now()) {
  const enc = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const data = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT || `${(process.env.APP_URL || "https://sc.collab.name.ng").replace(/\/$/, "")}/` })}`;
  return `${data}.${b64u(sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" }))}`;
}

export async function saveSubscription(userId: string, s: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  await db.insert(schema.pushSubscriptions).values({ userId, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth })
    .onConflictDoUpdate({ target: schema.pushSubscriptions.endpoint, set: { userId, p256dh: s.keys.p256dh, auth: s.keys.auth } });
}

/** Wakes every subscribed device of a user (best effort, 5 s per device). Gone subscriptions are removed. */
export async function pushWake(userId: string, ttl = 60): Promise<number> {
  const subs = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
  if (!subs.length) return 0;
  let keys: Keys;
  try { keys = await vapidKeys(); } catch { return 0; }
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const aud = new URL(s.endpoint).origin;
      const res = await fetch(s.endpoint, { method: "POST", headers: { TTL: String(ttl), Urgency: "high", "Content-Length": "0", Authorization: `vapid t=${vapidJwt(aud, keys.key)}, k=${keys.publicKey}` }, signal: AbortSignal.timeout(5000) });
      if (res.status === 404 || res.status === 410) await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, s.id));
      else if (res.ok) { ok++; await db.update(schema.pushSubscriptions).set({ lastOkAt: new Date() }).where(eq(schema.pushSubscriptions.id, s.id)); }
    } catch { /* offline push service: ignore */ }
  }));
  return ok;
}
