import DATA from "./states-lgas.json";

/**
 * Nigerian states (36 + FCT) and their 774 LGAs, bundled as static data (see states-lgas.json for the source).
 * Used by the searchable state and LGA pickers and by server-side validation (forms and CSV import).
 * Old free-text values keep working: they are shown as they are, with the closest valid match suggested.
 */
export const NG_SOURCE: string = (DATA as { source: string }).source;
export const NG_STATES_LGAS = (DATA as { states: Record<string, string[]> }).states;
export const NG_STATES: string[] = Object.keys(NG_STATES_LGAS);
export const STATE_LABEL = (s: string) => (s === "FCT" ? "FCT (Abuja)" : s);

export const normKey = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\b(state|lga|local government( area)?)\b/g, " ").replace(/[^a-z0-9]+/g, "");

const STATE_ALIASES: Record<string, string> = {
  abuja: "FCT", fct: "FCT", federalcapitalterritory: "FCT", fctabuja: "FCT", abujafct: "FCT", akwaibom: "Akwa Ibom", crossriver: "Cross River", nassarawa: "Nasarawa",
};
/** Common alternative spellings for LGAs (dataset spelling on the right). */
const LGA_ALIASES: Record<string, string> = {
  portharcourt: "Port-Harcourt", obioakpor: "Obia/Akpor", amac: "Abuja Municipal", municipalareacouncil: "Abuja Municipal", abujamunicipalareacouncil: "Abuja Municipal",
};

export function lgasOf(state: string | null | undefined): string[] {
  const s = matchState(state).value;
  return s ? NG_STATES_LGAS[s] ?? [] : [];
}

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** Closest option by edit distance on normalised keys, or by prefix. Null when nothing is reasonably close. */
export function closest(input: string, options: string[]): string | null {
  const k = normKey(input); if (!k) return null;
  let best: string | null = null, bestD = Infinity;
  for (const o of options) {
    const ok = normKey(o);
    if (ok.startsWith(k) || k.startsWith(ok)) { const d = Math.abs(ok.length - k.length) * 0.3; if (d < bestD) { bestD = d; best = o; } continue; }
    const d = lev(k, ok);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best && bestD <= Math.max(2, Math.ceil(k.length * 0.34)) ? best : null;
}

export type Match = { value: string | null; suggestion: string | null };

/** Exact (case, spacing, punctuation and "State" suffix ignored) or alias match; otherwise a suggestion. */
export function matchState(input: string | null | undefined): Match {
  const raw = String(input ?? "").trim(); if (!raw) return { value: null, suggestion: null };
  const k = normKey(raw);
  if (STATE_ALIASES[k]) return { value: STATE_ALIASES[k], suggestion: null };
  const hit = NG_STATES.find((s) => normKey(s) === k);
  return hit ? { value: hit, suggestion: null } : { value: null, suggestion: closest(raw, NG_STATES) };
}

export function matchLga(state: string | null | undefined, input: string | null | undefined): Match {
  const raw = String(input ?? "").trim(); if (!raw) return { value: null, suggestion: null };
  const list = lgasOf(state);
  const k = normKey(raw);
  const alias = LGA_ALIASES[k];
  if (alias && list.includes(alias)) return { value: alias, suggestion: null };
  const hit = list.find((l) => normKey(l) === k);
  if (hit) return { value: hit, suggestion: null };
  return { value: null, suggestion: closest(raw, list) };
}

/** Which state(s) an LGA name belongs to (some names, e.g. "Surulere", exist in more than one state). */
export function statesForLga(lga: string): string[] {
  const k = normKey(lga);
  return NG_STATES.filter((s) => NG_STATES_LGAS[s]!.some((l) => normKey(l) === k || LGA_ALIASES[k] === l));
}

export type StateLgaCheck = { ok: true; state: string | null; lga: string | null } | { ok: false; error: string; field: "state" | "lga" };

/**
 * Server-side check of a state + LGA pair (forms and CSV import). Blank is allowed (both optional); an LGA needs a state;
 * values are returned in their canonical spelling. Errors carry a "Did you mean …?" hint when one is close.
 */
export function checkStateLga(stateIn: string | null | undefined, lgaIn?: string | null | undefined): StateLgaCheck {
  const sRaw = String(stateIn ?? "").trim(), lRaw = String(lgaIn ?? "").trim();
  let state: string | null = null;
  if (sRaw) {
    const m = matchState(sRaw);
    if (!m.value) return { ok: false, field: "state", error: `"${sRaw}" is not a Nigerian state.${m.suggestion ? ` Did you mean ${m.suggestion}?` : " Pick one of the 36 states or the FCT."}` };
    state = m.value;
  }
  if (!lRaw) return { ok: true, state, lga: null };
  if (!state) {
    const owners = statesForLga(lRaw);
    return { ok: false, field: "lga", error: owners.length ? `Pick the state for LGA "${lRaw}" (${owners.join(" or ")}).` : `Pick a state before the LGA.` };
  }
  const l = matchLga(state, lRaw);
  if (!l.value) {
    const elsewhere = statesForLga(lRaw).filter((s) => s !== state);
    return { ok: false, field: "lga", error: `"${lRaw}" is not an LGA in ${STATE_LABEL(state)}.${l.suggestion ? ` Did you mean ${l.suggestion}?` : elsewhere.length ? ` It is in ${elsewhere.join(", ")}.` : ""}` };
  }
  return { ok: true, state, lga: l.value };
}

/* ---------- Geopolitical zones (for "operators in the north" etc.) ---------- */
export const NG_ZONES = {
  "North-Central": ["Benue", "FCT", "Kogi", "Kwara", "Nasarawa", "Niger", "Plateau"],
  "North-East": ["Adamawa", "Bauchi", "Borno", "Gombe", "Taraba", "Yobe"],
  "North-West": ["Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Sokoto", "Zamfara"],
  "South-East": ["Abia", "Anambra", "Ebonyi", "Enugu", "Imo"],
  "South-South": ["Akwa Ibom", "Bayelsa", "Cross River", "Delta", "Edo", "Rivers"],
  "South-West": ["Ekiti", "Lagos", "Ogun", "Ondo", "Osun", "Oyo"],
} as const satisfies Record<string, readonly string[]>;
export type NgZone = keyof typeof NG_ZONES;

/**
 * A region word → zones and states. "north" = North-Central + North-East + North-West; "south" = the three southern zones;
 * a zone name ("north east", "south-west", "middle belt"); or one state (with aliases such as "Abuja"). Null if unknown.
 */
export function resolveRegion(input: string | null | undefined): { label: string; zones: NgZone[]; states: string[] } | null {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  const k = raw.toLowerCase().replace(/[^a-z]+/g, " ").replace(/\b(the|zone|region|geopolitical|nigeria|states?)\b/g, " ").replace(/\s+/g, " ").trim();
  const z = (...zs: NgZone[]) => ({ label: zs.length === 1 ? zs[0]! : zs.join(", "), zones: zs, states: zs.flatMap((x) => [...NG_ZONES[x]]) });
  const compact = k.replace(/\s+/g, "");
  if (["north", "northern", "northernnigeria", "arewa"].includes(compact)) return { ...z("North-Central", "North-East", "North-West"), label: "the North (North-Central, North-East, North-West)" };
  if (["south", "southern", "southernnigeria"].includes(compact)) return { ...z("South-East", "South-South", "South-West"), label: "the South (South-East, South-South, South-West)" };
  const zoneKeys: Record<string, NgZone> = { northcentral: "North-Central", middlebelt: "North-Central", northeast: "North-East", northeastern: "North-East", northwest: "North-West", northwestern: "North-West", southeast: "South-East", southeastern: "South-East", southsouth: "South-South", niger_delta: "South-South", nigerdelta: "South-South", southwest: "South-West", southwestern: "South-West" };
  if (zoneKeys[compact]) return z(zoneKeys[compact]!);
  const st = matchState(raw);
  if (st.value) return { label: STATE_LABEL(st.value), zones: (Object.keys(NG_ZONES) as NgZone[]).filter((x) => (NG_ZONES[x] as readonly string[]).includes(st.value!)), states: [st.value] };
  return null;
}
