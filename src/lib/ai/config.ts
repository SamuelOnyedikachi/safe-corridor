import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { boolOr, intOr } from "@/lib/settings";
import { AI_FEATURE_KEYS, type AiFeature } from "./shared";

export type AiProviderName = "off" | "mock" | "replicate";

/**
 * Default models (all on Replicate). Official models are always warm and priced per token or per run; the ASR default is the
 * community openai/whisper model, whose latest version is looked up automatically. Every id can be changed with an env var,
 * and "owner/name:version" pins a version.
 */
export const DEFAULT_MODELS = {
  vision: "qwen/qwen3-7-plus",
  text: "qwen/qwen3-7-plus",
  embed: "ibm-granite/granite-embedding-278m-multilingual",
  asr: "openai/whisper",
} as const;
export type ModelKind = keyof typeof DEFAULT_MODELS;

export function aiProviderName(env: Record<string, string | undefined> = process.env): AiProviderName {
  const p = String(env.AI_PROVIDER ?? "off").trim().toLowerCase();
  if (p === "mock") return "mock";
  if (p === "replicate") return env.REPLICATE_API_TOKEN ? "replicate" : "off";
  return "off";
}

export function aiModels(env: Record<string, string | undefined> = process.env): Record<ModelKind, string> {
  const pick = (v: string | undefined, d: string) => (v && /^[\w.-]+\/[\w.-]+(:[0-9a-f]{16,})?$/.test(v.trim()) ? v.trim() : d);
  return {
    vision: pick(env.AI_VISION_MODEL, DEFAULT_MODELS.vision),
    text: pick(env.AI_TEXT_MODEL, DEFAULT_MODELS.text),
    embed: pick(env.AI_EMBED_MODEL, DEFAULT_MODELS.embed),
    asr: pick(env.AI_ASR_MODEL, DEFAULT_MODELS.asr),
  };
}

/** Problems to show the super admin (never the token itself). */
export function aiProblems(env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  const raw = String(env.AI_PROVIDER ?? "off").trim().toLowerCase();
  if (raw === "replicate" && !env.REPLICATE_API_TOKEN) out.push("AI_PROVIDER is replicate but REPLICATE_API_TOKEN is not set, so AI is off.");
  if (!["off", "mock", "replicate", ""].includes(raw)) out.push(`AI_PROVIDER "${raw}" is not known; use off, mock or replicate. AI is off.`);
  if (raw === "mock") out.push("AI_PROVIDER is mock: answers are canned and deterministic (for tests and the walkthrough), not real model output.");
  return out;
}

/* ---------------- Super admin AI settings (platform_settings key "ai") ---------------- */

export interface AiSettings {
  /** Per-feature switch. Effective only when AI_PROVIDER is mock or replicate. */
  features: Record<AiFeature, boolean>;
  /** Keep ID photos (encrypted, deleted by retention). Default off: photos are used for extraction and dropped. */
  keepIdImages: boolean;
  /** AI calls per user (or passenger phone) per hour. */
  perUserPerHour: number;
  /** Unusual movement: z-score threshold for speed, minimum past trips, minimum stop minutes. */
  anomalyZ: number;
  anomalyMinTrips: number;
  anomalyStopMin: number;
  /** Hotspots: minimum incidents per cluster, look-back days, grid cell size (km). */
  hotspotMinIncidents: number;
  hotspotDays: number;
  hotspotCellKm: number;
  /** Settlement flags: z-score threshold and minimum history days per park. */
  settlementZ: number;
}

export const AI_LIMITS = {
  perUserPerHour: [1, 500], anomalyZ: [2, 6], anomalyMinTrips: [2, 50], anomalyStopMin: [5, 120],
  hotspotMinIncidents: [2, 50], hotspotDays: [14, 730], hotspotCellKm: [2, 50], settlementZ: [2, 6],
} as const;

export const AI_DEFAULTS: AiSettings = {
  features: Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, true])) as Record<AiFeature, boolean>,
  keepIdImages: false, perUserPerHour: 30, anomalyZ: 3, anomalyMinTrips: 3, anomalyStopMin: 12,
  hotspotMinIncidents: 3, hotspotDays: 180, hotspotCellKm: 10, settlementZ: 3,
};

export function parseAiSettings(raw: unknown): AiSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = (o.features && typeof o.features === "object" ? o.features : {}) as Record<string, unknown>;
  const n = (k: keyof typeof AI_LIMITS) => intOr(o[k], AI_DEFAULTS[k] as number, AI_LIMITS[k][0], AI_LIMITS[k][1]);
  return {
    features: Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, boolOr(f[k], AI_DEFAULTS.features[k])])) as Record<AiFeature, boolean>,
    keepIdImages: boolOr(o.keepIdImages, false),
    perUserPerHour: n("perUserPerHour"), anomalyZ: n("anomalyZ"), anomalyMinTrips: n("anomalyMinTrips"), anomalyStopMin: n("anomalyStopMin"),
    hotspotMinIncidents: n("hotspotMinIncidents"), hotspotDays: n("hotspotDays"), hotspotCellKm: n("hotspotCellKm"), settlementZ: n("settlementZ"),
  };
}

let cache: { at: number; p: Promise<AiSettings> } | null = null;
export function getAiSettings(): Promise<AiSettings> {
  if (!cache || Date.now() - cache.at > 10_000) {
    const p = db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, "ai"))
      .then((rows) => parseAiSettings(rows[0]?.value)).catch(() => parseAiSettings(null));
    cache = { at: Date.now(), p };
  }
  return cache.p;
}
export function invalidateAiSettings() { cache = null; }

export async function saveAiSettings(s: AiSettings, userId: string) {
  const value = parseAiSettings(s) as unknown as object;
  await db.insert(schema.platformSettings).values({ key: "ai", value, updatedBy: userId })
    .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
  invalidateAiSettings();
}

/** A feature is on when the provider is not off and the super admin has not switched it off. */
export async function aiOn(feature: AiFeature): Promise<boolean> {
  if (aiProviderName() === "off") return false;
  return (await getAiSettings()).features[feature];
}
export async function aiFlags(...features: AiFeature[]): Promise<Record<AiFeature, boolean>> {
  const off = aiProviderName() === "off";
  const s = await getAiSettings();
  return Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, !off && s.features[k] && (!features.length || features.includes(k))])) as Record<AiFeature, boolean>;
}
