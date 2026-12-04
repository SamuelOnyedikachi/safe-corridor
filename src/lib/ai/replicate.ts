import { AiError, type AiProvider, type ProviderResult } from "./provider";
import type { ModelKind } from "./config";

/**
 * Replicate HTTP provider (https://api.replicate.com/v1).
 * - "owner/name" → POST /v1/models/{owner}/{name}/predictions (official models). If the model is not official (404/422), its latest
 *   version is looked up once (GET /v1/models/{owner}/{name}) and POST /v1/predictions is used with that version.
 * - "owner/name:version" → POST /v1/predictions with the pinned version.
 * - Sends `Prefer: wait=60` and polls `urls.get` if the prediction is still running. Images and audio go as data: URLs
 *   (nothing is uploaded to Replicate's file store, so nothing persists there beyond the prediction itself).
 * - Replicate's documentation says inputs and outputs of API predictions are removed from its servers after about an hour (see docs/ai.md).
 */
const BASE = process.env.REPLICATE_API_BASE ?? "https://api.replicate.com/v1";
const TIMEOUT_MS = (() => { const n = Number(process.env.AI_TIMEOUT_MS); return Number.isFinite(n) && n >= 5_000 && n <= 300_000 ? n : 60_000; })();

/** USD estimates (Replicate pricing pages, December 2026). Unknown models: no estimate. Override with AI_COST_TABLE (JSON). */
const PRICES: Record<string, { inPerM?: number; outPerM?: number; perRun?: number; perSecond?: number }> = {
  "qwen/qwen3-7-plus": { inPerM: 0.276, outPerM: 1.101 },
  "meta/meta-llama-3-70b-instruct": { inPerM: 0.65, outPerM: 2.75 },
  "meta/meta-llama-3-8b-instruct": { inPerM: 0.05, outPerM: 0.25 },
  "ibm-granite/granite-embedding-278m-multilingual": { perRun: 0.001 },
  "openai/whisper": { perSecond: 0.000725 },
  "openai/gpt-4o-mini-transcribe": { perRun: 0.003 },
};
function priceTable() {
  try { return { ...PRICES, ...(process.env.AI_COST_TABLE ? JSON.parse(process.env.AI_COST_TABLE) : {}) } as typeof PRICES; } catch { return PRICES; }
}
export function estimateCost(model: string, metrics: Record<string, number> | undefined): number | null {
  const p = priceTable()[model.split(":")[0]!];
  if (!p) return null;
  const m = metrics ?? {};
  let usd = 0, known = false;
  // Replicate reports token_input_count / token_output_count (older models: input_token_count / output_token_count).
  const tin = m.token_input_count ?? m.input_token_count, tout = m.token_output_count ?? m.output_token_count;
  if (p.inPerM != null && tin != null) { usd += (tin / 1e6) * p.inPerM; known = true; }
  if (p.outPerM != null && tout != null) { usd += (tout / 1e6) * p.outPerM; known = true; }
  if (p.perRun != null) { usd += p.perRun; known = true; }
  if (p.perSecond != null && m.predict_time != null) { usd += m.predict_time * p.perSecond; known = true; }
  return known ? Math.round(usd * 1e6) / 1e6 : null;
}

type Prediction = { id: string; status: string; output?: unknown; error?: unknown; metrics?: Record<string, number>; urls?: { get?: string } };
const versions = new Map<string, string>();

async function http(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new AiError("no_token");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), init.timeoutMs ?? TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  } catch (e) {
    throw new AiError((e as Error).name === "AbortError" ? "timeout" : "network");
  } finally { clearTimeout(t); }
}

async function latestVersion(ref: string): Promise<string> {
  const hit = versions.get(ref);
  if (hit) return hit;
  const r = await http(`${BASE}/models/${ref}`, { method: "GET", timeoutMs: 15_000 });
  if (!r.ok) throw new AiError(`http_${r.status}`);
  const j = (await r.json()) as { latest_version?: { id?: string } };
  const v = j.latest_version?.id;
  if (!v) throw new AiError("no_version");
  versions.set(ref, v);
  return v;
}

export async function predict(model: string, input: Record<string, unknown>): Promise<{ output: unknown; metrics?: Record<string, number> }> {
  const [ref, pinned] = model.split(":") as [string, string | undefined];
  const started = Date.now();
  const create = async (version?: string) => http(version ? `${BASE}/predictions` : `${BASE}/models/${ref}/predictions`, {
    method: "POST", headers: { Prefer: "wait=60" }, body: JSON.stringify(version ? { version, input } : { input }),
  });
  let res = await create(pinned ?? versions.get(ref));
  if (!pinned && !versions.get(ref) && (res.status === 404 || res.status === 422)) res = await create(await latestVersion(ref));
  // Replicate throttles new or low-credit accounts hard (a burst of 1). Wait as told (Retry-After, capped) and try again a few times.
  for (let attempt = 0; res.status === 429 && attempt < 4; attempt++) {
    const after = Number(res.headers.get("retry-after"));
    const waitMs = Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 5000 * (attempt + 1), 15_000);
    if (Date.now() - started + waitMs > TIMEOUT_MS) break;
    await new Promise((r) => setTimeout(r, waitMs));
    res = await create(pinned ?? versions.get(ref));
  }
  if (res.status === 429) throw new AiError("provider_rate_limited");
  if (!res.ok) throw new AiError(`http_${res.status}`);
  let p = (await res.json()) as Prediction;
  while (["starting", "processing"].includes(p.status)) {
    if (Date.now() - started > TIMEOUT_MS) {
      if (p.urls?.get) await http(`${p.urls.get}/cancel`, { method: "POST", timeoutMs: 5_000 }).catch(() => null);
      throw new AiError("timeout");
    }
    await new Promise((r) => setTimeout(r, 1000));
    const g = await http(p.urls?.get ?? `${BASE}/predictions/${p.id}`, { method: "GET", timeoutMs: 15_000 });
    if (!g.ok) throw new AiError(`http_${g.status}`);
    p = (await g.json()) as Prediction;
  }
  if (p.status !== "succeeded") throw new AiError(p.status === "canceled" ? "canceled" : "prediction_failed");
  return { output: p.output, metrics: p.metrics };
}

/** LLM output is usually an array of string chunks (streamed tokens). */
export const joinText = (o: unknown): string => (Array.isArray(o) ? o.map((x) => (typeof x === "string" ? x : "")).join("") : typeof o === "string" ? o : o && typeof o === "object" && "text" in o ? String((o as { text: unknown }).text) : "");

/** Input shapes per model family (the defaults use the official-model schema: prompt + system_prompt + image[]). */
export function textInput(model: string, system: string, prompt: string, maxTokens: number, temperature: number): Record<string, unknown> {
  if (/gpt-oss/.test(model)) return { prompt: `${system}\n\n${prompt}`, max_tokens: maxTokens, temperature };
  return { prompt, system_prompt: system, max_tokens: maxTokens, temperature };
}
export function visionInput(model: string, system: string, prompt: string, image: string, maxTokens: number): Record<string, unknown> {
  const base = textInput(model, system, prompt, maxTokens, 0);
  if (/^qwen\/qwen3/.test(model)) return { ...base, image: [image] };
  return { ...base, image };
}
export function embedInput(model: string, texts: string[]): Record<string, unknown> {
  if (/multilingual-e5|bge-large|nateraw/.test(model)) return { texts: JSON.stringify(texts), normalize_embeddings: true };
  if (/bge-m3/.test(model)) return { texts_json: JSON.stringify(texts) };
  return { texts };
}
export function parseEmbeddings(model: string, o: unknown): number[][] {
  if (Array.isArray(o) && Array.isArray(o[0])) return o as number[][];
  if (o && typeof o === "object") {
    const j = o as { embeddings?: { dense?: number[] }[]; embedding?: { dense?: number[] } | number[] };
    if (Array.isArray(j.embeddings)) return j.embeddings.map((e) => e.dense ?? []);
    if (Array.isArray(j.embedding)) return [j.embedding as number[]];
    if (j.embedding && "dense" in j.embedding) return [j.embedding.dense ?? []];
  }
  throw new AiError("invalid_output", `unexpected embedding output from ${model}`);
}
export function asrInput(model: string, audio: string, language?: string): Record<string, unknown> {
  if (/transcribe/.test(model)) return { audio_file: audio, ...(language ? { language } : {}) };
  return { audio, transcription: "plain text", translate: false, ...(language ? { language } : { language: "auto" }), temperature: 0 };
}
export function parseTranscript(o: unknown): string {
  if (o && typeof o === "object" && !Array.isArray(o) && "transcription" in o) return String((o as { transcription: unknown }).transcription ?? "").trim();
  return joinText(o).trim();
}

export function replicateProvider(models: Record<ModelKind, string>): AiProvider {
  const run = async <T>(kind: ModelKind, input: Record<string, unknown>, parse: (o: unknown) => T): Promise<ProviderResult<T>> => {
    const model = models[kind];
    const { output, metrics } = await predict(model, input);
    const out = parse(output);
    return { output: out, model, costUsd: estimateCost(model, metrics), outputChars: typeof out === "string" ? out.length : undefined };
  };
  return {
    name: "replicate",
    model: (k) => models[k],
    text: (r) => run("text", textInput(models.text, r.system, r.prompt, r.maxTokens ?? 600, r.temperature ?? 0.1), joinText),
    vision: (r) => run("vision", visionInput(models.vision, r.system, r.prompt, r.image, r.maxTokens ?? 600), joinText),
    embed: (texts) => run("embed", embedInput(models.embed, texts), (o) => parseEmbeddings(models.embed, o)),
    transcribe: (r) => run("asr", asrInput(models.asr, r.audio, r.language), parseTranscript),
  };
}
