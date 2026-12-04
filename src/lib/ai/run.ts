import { db, schema } from "@/db";
import { allowShared } from "@/lib/rateLimit";
import { aiOn, aiProviderName, getAiSettings } from "./config";
import { AiError, getProvider, type AiProvider, type ProviderResult } from "./provider";
import type { AiFeature } from "./shared";

export type AiActor = { userId?: string | null; key: string; kind: "staff" | "passenger" | "system" };
export type AiOutcome<T> = { ok: true; value: T; model: string; costUsd: number | null } | { ok: false; code: string; error: string };

const MESSAGES: Record<string, string> = {
  off: "AI is switched off on this server. Fill the form by hand.",
  disabled: "This AI feature is switched off by the administrator. Fill the form by hand.",
  rate_limited: "Too many AI requests. Wait a little, or fill the form by hand.",
  timeout: "The AI service took too long. Try again, or fill the form by hand.",
};
export const aiMessage = (code: string) => MESSAGES[code] ?? "The AI service is not available right now. Fill the form by hand.";

/** Records one AI call. Only metadata: no prompt, no output, no image, no personal data. */
export async function logAiCall(row: { feature: string; provider: string; model?: string | null; actor: AiActor; ok: boolean; latencyMs: number; costUsd?: number | null; inputChars?: number; outputChars?: number; error?: string | null }) {
  try {
    await db.insert(schema.aiCalls).values({
      feature: row.feature, provider: row.provider, model: row.model ?? null, actorUserId: row.actor.kind === "staff" ? row.actor.userId ?? null : null,
      actorKind: row.actor.kind, ok: row.ok, latencyMs: row.latencyMs, costUsd: row.costUsd ?? null, inputChars: row.inputChars ?? null,
      outputChars: row.outputChars ?? null, error: row.error ? row.error.slice(0, 40) : null,
    });
  } catch (e) { console.error("[ai] audit insert failed", (e as Error).message); }
}

/**
 * Runs one AI call for a feature: checks the provider and the feature switch, rate-limits per user, times it, records it in the
 * AI audit and never throws (fail soft: callers show the manual form). `inputChars` is the size of what was sent, for cost review.
 */
export async function runAi<T>(feature: AiFeature, actor: AiActor, inputChars: number, fn: (p: AiProvider) => Promise<ProviderResult<T>>, opts: { skipRateLimit?: boolean } = {}): Promise<AiOutcome<T>> {
  const provider = aiProviderName();
  if (provider === "off") return { ok: false, code: "off", error: aiMessage("off") };
  if (!(await aiOn(feature))) return { ok: false, code: "disabled", error: aiMessage("disabled") };
  if (!opts.skipRateLimit && actor.kind !== "system") {
    const { perUserPerHour } = await getAiSettings();
    if (!(await allowShared(`ai:${actor.key}`, perUserPerHour, 3_600_000))) {
      await logAiCall({ feature, provider, actor, ok: false, latencyMs: 0, inputChars, error: "rate_limited" });
      return { ok: false, code: "rate_limited", error: aiMessage("rate_limited") };
    }
  }
  const p = await getProvider();
  if (!p) return { ok: false, code: "off", error: aiMessage("off") };
  const t0 = Date.now();
  try {
    const r = await fn(p);
    await logAiCall({ feature, provider, model: r.model, actor, ok: true, latencyMs: Date.now() - t0, costUsd: r.costUsd, inputChars, outputChars: r.outputChars });
    return { ok: true, value: r.output, model: r.model, costUsd: r.costUsd };
  } catch (e) {
    const code = e instanceof AiError ? e.code : "error";
    await logAiCall({ feature, provider, actor, ok: false, latencyMs: Date.now() - t0, inputChars, error: code });
    if (!(e instanceof AiError)) console.error(`[ai] ${feature} failed`, (e as Error).message);
    return { ok: false, code, error: aiMessage(code) };
  }
}

/** Pulls the first JSON object out of a model answer (models sometimes wrap it in prose or ``` fences). */
export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "").trim();
  const start = t.indexOf("{");
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i]!;
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}") { depth--; if (depth === 0) { try { return JSON.parse(t.slice(start, i + 1)); } catch { return null; } } }
  }
  return null;
}

/** Validates a data: URL for an image or audio upload and returns its size in bytes (rejects anything else). */
export function checkDataUrl(s: unknown, kind: "image" | "audio", maxBytes: number): { ok: true; bytes: number; mime: string } | { ok: false; error: string } {
  if (typeof s !== "string") return { ok: false, error: "No file received." };
  const m = /^data:([a-z]+\/[a-z0-9.+-]+)(?:;[a-z0-9=.-]+)*;base64,/i.exec(s.slice(0, 200));
  if (!m) return { ok: false, error: "The file could not be read." };
  const mime = m[1]!.toLowerCase();
  const okMime = kind === "image" ? /^image\/(jpeg|png|webp)$/.test(mime) : /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|m4a)$/.test(mime) || mime === "text/plain";
  if (!okMime) return { ok: false, error: kind === "image" ? "Use a JPEG, PNG or WebP photo." : "Unsupported audio format." };
  const b64 = s.slice(m[0].length);
  if (!/^[A-Za-z0-9+/=]+$/.test(b64)) return { ok: false, error: "The file could not be read." };
  const bytes = Math.floor((b64.length * 3) / 4);
  if (bytes > maxBytes) return { ok: false, error: `The file is too large (max ${Math.round(maxBytes / 1024)} KB).` };
  return { ok: true, bytes, mime };
}

/** "Today" in Lagos as YYYY-MM-DD (the box and the server run in UTC; tickets are dated locally). */
export const lagosToday = (d = new Date()) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
