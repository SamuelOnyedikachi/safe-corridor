import { aiModels, aiProviderName, type ModelKind } from "./config";

export interface ProviderResult<T> { output: T; model: string; costUsd: number | null; outputChars?: number }

/** What a feature asks for. `task` lets the mock provider answer deterministically; real providers ignore it. */
export interface TextRequest { task: string; system: string; prompt: string; maxTokens?: number; temperature?: number }
export interface VisionRequest extends TextRequest { image: string /* data: URL */ }
export interface AsrRequest { audio: string /* data: URL */; language?: string }

export interface AiProvider {
  name: "replicate" | "mock";
  text(r: TextRequest): Promise<ProviderResult<string>>;
  vision(r: VisionRequest): Promise<ProviderResult<string>>;
  embed(texts: string[]): Promise<ProviderResult<number[][]>>;
  transcribe(r: AsrRequest): Promise<ProviderResult<string>>;
  model(kind: ModelKind): string;
}

export class AiError extends Error {
  /** A short code safe to store in the audit (never provider text that might echo the input). */
  constructor(public code: string, message?: string) { super(message ?? code); }
}

let cached: { key: string; p: AiProvider } | null = null;
/** The configured provider, or null when AI_PROVIDER is off (or replicate without a token). */
export async function getProvider(): Promise<AiProvider | null> {
  const name = aiProviderName();
  if (name === "off") return null;
  const models = aiModels();
  const key = `${name}|${JSON.stringify(models)}`;
  if (cached?.key === key) return cached.p;
  const p = name === "mock" ? (await import("./mock")).mockProvider(models) : (await import("./replicate")).replicateProvider(models);
  cached = { key, p };
  return p;
}
export function resetProvider() { cached = null; }
