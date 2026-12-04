/**
 * Local, deterministic helpers. They never call a provider, so they are safe for personal data (names, plates) and are also
 * what the mock provider answers with. Real models are used on top of them, never instead of the guardrails here.
 */
import { createHash } from "crypto";

export const LOCAL_DIM = 768;

const STOP = new Set(["motor", "park", "parks", "garage", "terminal", "the", "and", "of", "ltd", "limited", "nig", "nigeria", "co", "company", "transport", "transports", "services", "ventures", "enterprises", "demo", "plc", "int", "intl", "international"]);
/** Lower case, accents and punctuation removed, "(demo)" and common park/company words dropped, initials joined (G.U.O → guo). */
export function normName(s: string, keepStop = false): string {
  const base = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\(demo\)/g, " ").replace(/\b([a-z])\.(?=[a-z]\.?)/g, "$1").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  const words = base.split(/\s+/).filter(Boolean);
  const kept = keepStop ? words : words.filter((w) => !STOP.has(w));
  return (kept.length ? kept : words).join(" ");
}
export const normPlate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function hashIdx(tok: string, dim: number): [number, number] {
  const h = createHash("md5").update(tok).digest();
  return [h.readUInt32LE(0) % dim, (h[4]! & 1) ? 1 : -1];
}

/** Character-trigram + word "embedding" (hashing trick, L2-normalised). Good at spelling variants, useless for meaning. */
export function localEmbed(text: string, dim = LOCAL_DIM): number[] {
  const v = new Array<number>(dim).fill(0);
  const n = normName(text);
  const padded = ` ${n} `;
  for (let i = 0; i < padded.length - 2; i++) { const [k, s] = hashIdx("c:" + padded.slice(i, i + 3), dim); v[k]! += s; }
  for (const w of n.split(" ")) if (w) { const [k, s] = hashIdx("w:" + w, dim); v[k]! += 2 * s; }
  return l2(v);
}
export function l2(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => x / n);
}
export function cosine(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}
/** Lexical similarity 0–1 of two names (cosine of local embeddings, with a bonus for exact normalised equality). */
export function nameSimilarity(a: string, b: string): number {
  const na = normName(a), nb = normName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.replace(/ /g, "") === nb.replace(/ /g, "")) return 0.98;
  const c = cosine(localEmbed(a), localEmbed(b));
  const contains = na.length >= 3 && nb.length >= 3 && (na.includes(nb) || nb.includes(na)) ? 0.15 : 0;
  // Word cover: every distinctive word of the shorter name found (allowing a typo) in the longer one, e.g.
  // "Garison Park Port Harcourt" ~ "Garrison Park (demo)". Weighted down when the longer name has many extra words.
  const [s, l] = [na.split(" "), nb.split(" ")].sort((x, y) => x.length - y.length) as [string[], string[]];
  const cover = s.reduce((acc, w) => acc + Math.max(...l.map((x) => wordSim(w, x))), 0) / s.length;
  const words = cover * (0.75 + 0.2 * (s.length / l.length));
  return Math.max(0, Math.min(0.97, Math.max(c + contains, words)));
}
function wordSim(a: string, b: string): number {
  if (a === b) return 1;
  const d = editDistance(a, b), n = Math.min(a.length, b.length);
  return d === 1 && n >= 4 ? 0.9 : d === 2 && n >= 6 ? 0.75 : 0;
}
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/* ---------------- Heuristic triage (also the fallback when the model's answer is unusable) ---------------- */

export type TriageResult = { trigger: string; severity: "low" | "medium" | "high"; summary: string; confidence: number };
const RULES: [RegExp, string, "low" | "medium" | "high"][] = [
  [/\b(kidnap|abduct|gun|armed|robber|robbers|robbery|robbing|attack|attacks|attacked|attacking|bandit|bandits|hijack|hijacked|shoot|shooting|shot|gunmen|ole|ọlọṣà|barayi|masu garkuwa|ndi ohi)\b/i, "security", "high"],
  [/\b(crash|accident|collid|collision|somersault|overturn|tumble|fall inside gutter|hatsari|ijamba|ihe mberede)\b/i, "accident", "high"],
  [/\b(fire|burn|smoke|wuta|gobara)\b/i, "accident", "high"], // not "ina": in Hausa it means "where"
  [/\b(missing|cannot find|can't find|lost passenger|no show up|disappear|ba a gan|sonu)\b/i, "missing_passenger", "high"],
  [/\b(threat|harass|fight|drunk|knife|machete|cutlass|sticks|police extort|extortion|touts?|area boys?|road ?block|block(ed|ing)? (the |di |dis )?road|fake checkpoint)\b/i, "security", "medium"],
  [/\b(break ?down|broke(n)? down|spoil|engine|tyre|tire|flat|puncture|overheat|no fuel|fuel finish|mota ta lalace|moto baje)\b/i, "breakdown", "medium"],
  [/\b(late|delay|overdue|still not reach|never reach|traffic|go slow|hold[- ]?up)\b/i, "overdue", "low"],
  [/\b(wrong road|different road|off route|not the normal road|detour|diversion|change(d)? route)\b/i, "deviation", "medium"],
  [/\b(stop(ped)? for long|long stop|parked for|waiting for (an )?hour)\b/i, "long_stop", "medium"],
];
export function heuristicTriage(text: string): TriageResult {
  const t = text.trim();
  for (const [re, trigger, severity] of RULES) if (re.test(t)) return { trigger, severity, summary: summarize(t), confidence: 0.6 };
  return { trigger: "other", severity: "low", summary: summarize(t), confidence: 0.3 };
}
const summarize = (t: string) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > 160 ? s.slice(0, 157) + "…" : s; };

/* ---------------- Passenger assistant: language and intent ---------------- */

export type AssistantIntent = { intent: "where" | "report" | "other"; lang: "en" | "pcm" | "ha" | "yo" | "ig" };
export function heuristicIntent(message: string): AssistantIntent {
  // Tones and dots removed (ọkọ̀ → oko, níbo → nibo) so the plain-letter word lists below match Yoruba and Igbo spellings.
  const m = message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const lang: AssistantIntent["lang"] =
    /\b(ina|yaushe|mota|motar|don allah|ina son)\b/.test(m) ? "ha"
    : /\b(nibo|ọkọ|oko|nígbà|nigba|e jọọ|ejo|mo fe)\b/.test(m) ? "yo"
    : /\b(ebee|ụgbọ|ugbo|biko|kedu|achọrọ)\b/.test(m) ? "ig"
    : /\b(wey|dey|abeg|una|wetin|don reach|no fit|e don)\b/.test(m) ? "pcm" : "en";
  const where = /\b(where|wey|ina|nibo|ebee|reach|arrive|eta|location|how far|when|yaushe|nigba|nígbà|status)\b/.test(m);
  const report = /\b(report|problem|wahala|help|emergency|accident|crash|rob|robbers?|robbing|attack(?:s|ed|ing)?|break ?down|spoil|harass(?:ing|ed)?|missing|sick|fight(?:ing)?|guns?|gunmen|kidnap(?:ped|pers?)?|matsala|ìṣòro|isoro|nsogbu)\b/.test(m) || !["other", "overdue"].includes(heuristicTriage(m).trigger);
  return { intent: report && !/\bwhere is my\b/.test(m) ? "report" : where ? "where" : report ? "report" : "other", lang };
}

/* ---------------- Natural-language search (fallback parser) ---------------- */

export type SearchFilters = {
  target: "incidents" | "trips" | "audit";
  triggers: string[]; severity: string[]; status: string[];
  sinceDays: number | null; near: string | null; operator: string | null; text: string | null; actions: string[]; actor: string | null;
};
const TRIGGER_WORDS: [RegExp, string][] = [
  [/panic|sos/i, "panic"], [/duress/i, "duress"], [/passenger panic/i, "passenger_panic"], [/crash/i, "crash"], [/accident/i, "accident"],
  [/deviat|off[- ]route|detour/i, "deviation"], [/long stop|stopped/i, "long_stop"], [/signal|silence|lost contact/i, "signal_loss"],
  [/tamper/i, "tamper"], [/break ?down/i, "breakdown"], [/missing/i, "missing_passenger"], [/overdue|late/i, "overdue"], [/security|robbery|kidnap|attack/i, "security"],
];
export function heuristicSearch(q: string, target: "incidents" | "trips" | "audit"): SearchFilters {
  const s = q.toLowerCase();
  const triggers = target === "audit" ? [] : TRIGGER_WORDS.filter(([re]) => re.test(s)).map(([, t]) => t);
  const severity = ["high", "medium", "low"].filter((x) => new RegExp(`\\b${x}\\b`).test(s));
  const status = ["open", "acknowledged", "confirmed", "closed"].filter((x) => new RegExp(`\\b${x}\\b`).test(s)).concat(/false alarm/.test(s) ? ["false_alarm"] : []);
  let sinceDays: number | null = null;
  if (/today/.test(s)) sinceDays = 1; else if (/yesterday/.test(s)) sinceDays = 2;
  else if (/last week|this week|past week|7 days/.test(s)) sinceDays = 7; else if (/last month|this month|30 days/.test(s)) sinceDays = 30;
  const nd = /last (\d{1,3}) days?/.exec(s); if (nd) sinceDays = Number(nd[1]);
  const near = /\b(?:near|around|at|in)\s+([a-z][a-z .'-]{2,30}?)(?=\s+(?:last|this|today|yesterday|for|by|with|from|in the|since)\b|[,.?]|$)/i.exec(q)?.[1]?.trim() ?? null;
  const operator = /\b(?:operator|by|company)\s+([a-z0-9][a-z0-9 .&'-]{2,40}?)(?=\s+(?:last|this|today|near|in|since)\b|[,.?]|$)/i.exec(q)?.[1]?.trim() ?? null;
  const actions: string[] = [];
  if (target === "audit") {
    for (const [re, a] of [[/manifest/, "manifest_view"], [/directory|passenger (?:view|search)/, "directory_view"], [/sign ?in|login/, "login"], [/import/, "import_commit"], [/handoff|handed/, "agency_handoff"], [/confirm/, "incident_confirm"], [/setting/, "settings_update"], [/corridor/, "corridor_create"], [/ai/, "ai_settings"]] as [RegExp, string][]) if (re.test(s)) actions.push(a);
  }
  const actor = /\bby\s+([a-z0-9._-]{3,40})/i.exec(q)?.[1] ?? null;
  return { target, triggers, severity, status, sinceDays, near, operator: target === "audit" ? null : operator, text: null, actions, actor: target === "audit" ? actor : null };
}
