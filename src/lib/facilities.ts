import { z } from "zod";
import type { FacilitySuggestion } from "@/db/schema";
import { normalizeNgPhone } from "./phone";
import { haversineM, type LngLat } from "./geo";

/**
 * Clean-up suggestions for imported places (hospitals, health centres and the other landmark kinds). Two layers:
 *  - rules (always): trims addresses and plus codes off names, title-cases shouting names, classifies the facility level from the
 *    name and tags, reads phone numbers that are in the source tags, and flags near-identical neighbours as duplicates;
 *  - AI (optional, feature "facilityClean"): the same fields from a text model, validated so it can only shorten or tidy the
 *    name it was given (every word must come from the source), choose a level from a fixed list, and return phones that appear
 *    in the source text. Nothing is approved or invented here; the admin reviews every suggestion.
 */
export const FACILITY_LEVELS = { teaching: "Teaching hospital", fmc: "Federal Medical Centre", general: "General hospital", specialist: "Specialist hospital", private: "Private hospital", phc: "Primary health centre", clinic: "Clinic", pharmacy: "Pharmacy", unknown: "Not known" } as const;
export type FacilityLevel = keyof typeof FACILITY_LEVELS;

export interface FacilityInput { i: number; kind: string; name: string; tags: Record<string, string>; at: LngLat }

const SMALL = new Set(["of", "and", "the", "for", "de", "in", "at", "on"]);
const ACRONYM = /^(phc|fmc|uth|luth|ubth|nhis|frsc|lga|lgea|ecwa|rccg|cac|mfm|nnpc|mrs|ap|oando|total|conoil|hq|fct|bhc|chc|cphc|nysc|nis|ncs|npf|dpo|cms|uk|usa|ii|iii|iv)$/i;

/** "FHHJ+P7P Kwara State Government House, Oko Erin 240101, Kwara, Nigeria" → "Kwara State Government House". */
export function cleanName(raw: string): string {
  let s = raw.replace(/\s+/g, " ").trim();
  s = s.replace(/^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\s*/i, ""); // plus code prefix
  const parts = s.split(/\s*,\s*/);
  if (parts.length > 1 && parts[0].length >= 4) s = parts[0]; // "Name, street, town, Nigeria" keeps the name
  s = s.replace(/\s*\b(nigeria)\b\.?$/i, "").replace(/[.\s]+$/, "");
  const shouting = s === s.toUpperCase() && /[A-Z]{4}/.test(s), lower = s === s.toLowerCase();
  if (shouting || lower) s = s.toLowerCase().split(" ").map((w, k) => (ACRONYM.test(w) ? w.toUpperCase() : k > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
  return s.slice(0, 120);
}

export function levelOf(kind: string, name: string, tags: Record<string, string>): FacilityLevel | null {
  if (!["hospital", "health", "pharmacy"].includes(kind)) return null;
  const n = `${name} ${tags["healthcare:speciality"] ?? ""} ${tags["health_facility:type"] ?? ""}`.toLowerCase();
  if (kind === "pharmacy" || /pharmac|chemist|drug store/.test(n)) return "pharmacy";
  if (/teaching hospital|university .*hospital|\buth\b|college hospital/.test(n)) return "teaching";
  if (/federal medical cent|\bfmc\b|national hospital|federal neuro|federal staff hosp/.test(n)) return "fmc";
  if (/primary health|\bphc\b|health post|basic health|comprehensive health|health cent(er|re)|dispensary|maternity|\bbhc\b|\bchc\b/.test(n)) return "phc";
  if (/specialist/.test(n)) return "specialist";
  if (/general hospital|cottage hospital|state hospital|district hospital/.test(n)) return "general";
  if (/clinic|medical cent(er|re)|consultant|diagnostic|laborator/.test(n) || kind === "health") return "clinic";
  if (tags["operator:type"] === "private" || /hospital/.test(n)) return tags["operator:type"] === "government" || tags["operator:type"] === "public" ? "general" : "private";
  return "unknown";
}

/** Phone numbers present in the source tags (Nigerian numbers, normalised to +234…). */
export function phonesIn(tags: Record<string, string>): string[] {
  const raw = ["phone", "contact:phone", "contact:mobile", "mobile", "telephone"].map((k) => tags[k]).filter(Boolean).join(";");
  const out = new Set<string>();
  for (const piece of raw.split(/[;,/]| or /)) { const p = normalizeNgPhone(piece.trim()); if (p) out.add(p); }
  return [...out].slice(0, 3);
}

const tokens = (s: string) => new Set(s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["the", "and", "hospital", "clinic", "centre", "center", "health", "state", "nigeria"].includes(w)));
/** Two places of the same kind within 150 m whose names share their distinctive words (or one has no name). */
export function looksDuplicate(a: { kind: string; name: string; at: LngLat }, b: { kind: string; name: string; at: LngLat }) {
  if (a.kind !== b.kind || haversineM(a.at, b.at) > 150) return false;
  const ta = tokens(a.name), tb = tokens(b.name);
  if (!ta.size || !tb.size) return true;
  let common = 0; for (const w of ta) if (tb.has(w)) common++;
  return common / Math.min(ta.size, tb.size) >= 0.6;
}

export function ruleSuggestion(f: FacilityInput): FacilitySuggestion {
  return { by: "rules", name: cleanName(f.name), level: levelOf(f.kind, f.name, f.tags) ?? "", phones: phonesIn(f.tags), duplicateOf: null, notes: null };
}

/* ---------------- AI layer (suggest-only, validated against the source) ---------------- */

const Out = z.array(z.object({ i: z.coerce.number().int(), name: z.string().max(160).catch(""), level: z.string().catch("unknown"), phones: z.array(z.string()).catch([]), note: z.string().max(200).nullable().optional().catch(null) }));

/** The AI may only tidy: every word of its name must be in the source name (any order), it can't be empty, and phones must be in the source. */
export function acceptAiName(source: string, proposed: string): boolean {
  const src = new Set(source.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean));
  const words = proposed.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const expand: Record<string, string[]> = { phc: ["primary", "health", "centre", "center"], fmc: ["federal", "medical", "centre", "center"], centre: ["center"], center: ["centre"], hospital: ["hosp"], general: ["gen"] };
  return words.length > 0 && words.every((w) => src.has(w) || (expand[w] ?? []).some((x) => src.has(x)) || Object.entries(expand).some(([k, v]) => v.includes(w) && src.has(k)));
}

export async function aiSuggestions(batch: FacilityInput[], actor: { key: string; userId?: string | null }): Promise<Map<number, FacilitySuggestion>> {
  const out = new Map<number, FacilitySuggestion>();
  if (!batch.length) return out;
  const { runAi, extractJson } = await import("./ai/run");
  const lines = batch.map((f) => JSON.stringify({ i: f.i, kind: f.kind, name: f.name, operator: f.tags.operator ?? null, operatorType: f.tags["operator:type"] ?? null, speciality: f.tags["healthcare:speciality"] ?? null, phone: [f.tags.phone, f.tags["contact:phone"]].filter(Boolean).join("; ") || null }));
  const input = lines.join("\n").slice(0, 12_000);
  const r = await runAi("facilityClean", { key: actor.key, userId: actor.userId ?? null, kind: "system" }, input.length, (p) => p.text({
    task: "facilityClean",
    system: "You tidy names of real places imported from OpenStreetMap in Nigeria. You never invent places, words, numbers or details. Answer with JSON only.",
    prompt: `For each line between the tags return {i, name, level, phones, note}. name: the same place name, tidied (drop addresses, plus codes, 'Nigeria', fix ALL CAPS); use only words from the input name. level: one of ${Object.keys(FACILITY_LEVELS).join(", ")} for health places, "" otherwise. phones: only numbers present in the input phone field. note: at most one short sentence, or null. Return {"items": [...]}.\n<input>${input}</input>`,
    maxTokens: 1500, temperature: 0,
  }));
  if (!r.ok) return out;
  const parsed = Out.safeParse((extractJson(r.value) as { items?: unknown } | null)?.items);
  if (!parsed.success) return out;
  const byI = new Map(batch.map((f) => [f.i, f]));
  for (const x of parsed.data) {
    const f = byI.get(x.i); if (!f) continue;
    const srcPhones = new Set(phonesIn(f.tags));
    const name = x.name.trim() && acceptAiName(f.name, x.name) ? x.name.trim().slice(0, 120) : cleanName(f.name);
    const level = (x.level in FACILITY_LEVELS ? x.level : levelOf(f.kind, f.name, f.tags)) ?? "";
    const phones = x.phones.map((p) => normalizeNgPhone(p)).filter((p): p is string => !!p && srcPhones.has(p));
    out.set(f.i, { by: "ai", model: r.model, name, level: ["hospital", "health", "pharmacy"].includes(f.kind) ? level : "", phones: phones.length ? phones : [...srcPhones], duplicateOf: null, notes: x.note ?? null });
  }
  return out;
}
