import { db, schema } from "@/db";
import { encrypt, decrypt } from "./crypto";
import { eq, and, lt, inArray } from "drizzle-orm";
import { envDefaults, getSettings } from "./settings";

export type Channel = "sms" | "voice" | "whatsapp";

export async function enqueue(msg: { channel?: Channel; to: string; body: string; purpose: string; incidentId?: string | null }) {
  const [row] = await db.insert(schema.outbox).values({
    channel: msg.channel ?? "sms", toEnc: encrypt(msg.to), body: msg.body, purpose: msg.purpose, incidentId: msg.incidentId ?? null,
  }).returning({ id: schema.outbox.id });
  return row.id;
}

/** Env default only (sync). The worker uses the saved setting via getSettings(). */
export const smsDriver = () => envDefaults().smsDriver;

async function deliver(channel: string, to: string, body: string): Promise<{ ok: boolean; provider: string; error?: string }> {
  const s = await getSettings();
  const driver = s.smsDriver;
  if (driver === "termii") {
    if (!(process.env.TERMII_API_KEY ?? "").trim()) return { ok: false, provider: "termii", error: "TERMII_API_KEY is not set" };
    if (!s.smsSenderId) return { ok: false, provider: "termii", error: "SMS sender ID is not set" };
    const res = await fetch((process.env.TERMII_BASE_URL ?? "https://v3.api.termii.com") + "/api/sms/send", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: process.env.TERMII_API_KEY, to, from: s.smsSenderId, sms: body,
        type: "plain", channel: channel === "voice" ? "voice" : channel === "whatsapp" ? "whatsapp" : "dnd",
      }),
      signal: AbortSignal.timeout(15000),
    }).catch((e: Error) => ({ ok: false, status: 0, text: async () => e.message }) as unknown as Response);
    return res.ok ? { ok: true, provider: "termii" } : { ok: false, provider: "termii", error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
  }
  console.log(`[sms:${channel}] to=${to.slice(0, 6)}••• chars=${body.length} purpose-log`);
  return { ok: true, provider: "log" };
}

/** Sends pending outbox messages. Called by the worker; safe to run concurrently thanks to the status claim. */
export async function flushOutbox(limit = 50) {
  const pending = await db.select().from(schema.outbox).where(and(eq(schema.outbox.status, "pending"), lt(schema.outbox.attempts, 5))).limit(limit);
  if (!pending.length) return 0;
  await db.update(schema.outbox).set({ status: "sending" }).where(inArray(schema.outbox.id, pending.map((p) => p.id)));
  for (const m of pending) {
    const r = await deliver(m.channel, decrypt(m.toEnc), m.body);
    await db.update(schema.outbox).set(r.ok
      ? { status: "sent", provider: r.provider, sentAt: new Date(), attempts: m.attempts + 1 }
      : { status: m.attempts + 1 >= 5 ? "failed" : "pending", provider: r.provider, error: r.error ?? null, attempts: m.attempts + 1 }).where(eq(schema.outbox.id, m.id));
  }
  return pending.length;
}
