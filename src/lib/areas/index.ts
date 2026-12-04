import DATA from "./nigeria-areas.json";
import type { LngLat } from "../geo";

/**
 * Offline Nigerian place boundaries for "mark area": 37 states (incl. FCT), 109 senatorial districts, 774 LGAs and 714 named settlements,
 * from OCHA's COD-AB dataset on HDX (CC BY-IGO). Shipped in the repo; no map API is called.
 * Settlements are points, so a town becomes a circle of `townRadiusKm` around its centre.
 */
type Area = { id: string; name: string; level: "state" | "senatorial" | "lga"; state: string | null; bbox: [number, number, number, number]; ring: LngLat[] };
type Town = { name: string; lga: string | null; state: string | null; at: LngLat };
const D = DATA as unknown as { source: string; areas: Area[]; towns: Town[] };
export const AREAS_SOURCE = D.source;

export interface AreaHit { id: string; name: string; level: "state" | "senatorial" | "lga" | "town"; label: string; state: string | null }
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const LEVEL = { state: "State", senatorial: "Senatorial district", lga: "LGA", town: "Town" } as const;

export function searchAreas(q: string, limit = 12): AreaHit[] {
  const n = norm(q).replace(/\b(state|lga|local government( area)?|senatorial( district| zone)?|district|zone)\b/g, "").replace(/\s+/g, " ").trim();
  if (n.length < 2) return [];
  const scored: { hit: AreaHit; s: number }[] = [];
  const score = (name: string) => { const x = norm(name); return x === n ? 0 : x.startsWith(n) ? 1 : x.split(" ").some((w) => w.startsWith(n)) ? 2 : x.includes(n) ? 3 : -1; };
  for (const a of D.areas) {
    const s = score(a.name); if (s < 0) continue;
    // "Abia" ranks the state first, then its senatorial districts, then LGAs.
    scored.push({ s: s * 3 + (a.level === "state" ? 0 : a.level === "senatorial" ? 0.5 : 1), hit: { id: a.id, name: a.name, level: a.level, state: a.state, label: `${a.name} · ${LEVEL[a.level]}${a.level !== "state" && a.state ? `, ${a.state}` : ""}` } });
  }
  for (const t of D.towns) {
    const s = score(t.name); if (s < 0) continue;
    scored.push({ s: s * 3 + 2, hit: { id: `town:${t.name}:${t.state ?? ""}`, name: t.name, level: "town", state: t.state, label: `${t.name} · Town${t.lga ? `, ${t.lga}` : ""}${t.state ? `, ${t.state}` : ""}` } });
  }
  const seen = new Set<string>();
  return scored.sort((a, b) => a.s - b.s || a.hit.name.localeCompare(b.hit.name)).map((x) => x.hit).filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true))).slice(0, limit);
}

/** Every area of one level (e.g. the 109 senatorial districts), sorted by state then name, for a pick list. */
export function listAreas(level: "state" | "senatorial"): AreaHit[] {
  return D.areas.filter((a) => a.level === level).sort((a, b) => (a.state ?? "").localeCompare(b.state ?? "") || a.name.localeCompare(b.name))
    .map((a) => ({ id: a.id, name: a.name, level: a.level, state: a.state, label: `${a.name} · ${LEVEL[a.level]}${level !== "state" && a.state ? `, ${a.state}` : ""}` }));
}

/** A circle polygon (24 points) of `km` around a point. */
export function circle(c: LngLat, km: number, n = 24): LngLat[] {
  const out: LngLat[] = [];
  const dLat = km / 110.574, dLon = km / (111.32 * Math.cos((c[1] * Math.PI) / 180));
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; out.push([Number((c[0] + dLon * Math.cos(a)).toFixed(5)), Number((c[1] + dLat * Math.sin(a)).toFixed(5))]); }
  return out;
}

export function getArea(id: string, townRadiusKm = 5): { id: string; name: string; level: AreaHit["level"]; state: string | null; ring: LngLat[]; note: string | null } | null {
  if (id.startsWith("town:")) {
    const [, name, state] = id.split(":");
    const t = D.towns.find((x) => x.name === name && (x.state ?? "") === state);
    if (!t) return null;
    return { id, name: t.name, level: "town", state: t.state, ring: circle(t.at, townRadiusKm), note: `Town centre with a ${townRadiusKm} km radius (the dataset has town points, not town boundaries).` };
  }
  const a = D.areas.find((x) => x.id === id);
  return a ? { id: a.id, name: a.name, level: a.level, state: a.state, ring: a.ring, note: null } : null;
}

/** Which state and LGA contain a point (bounding-box prefilter, then point-in-polygon). */
export function areaAt(p: LngLat): { state: string | null; lga: string | null; senatorial: string | null } {
  const inside = (r: LngLat[]) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) ins = !ins; } return ins; };
  let state: string | null = null, lga: string | null = null, senatorial: string | null = null;
  for (const a of D.areas) {
    if (p[0] < a.bbox[0] || p[0] > a.bbox[2] || p[1] < a.bbox[1] || p[1] > a.bbox[3]) continue;
    if (!inside(a.ring)) continue;
    if (a.level === "state") state = a.name; else if (a.level === "senatorial") senatorial = a.name; else { lga = a.name; state ??= a.state; }
  }
  return { state, lga, senatorial };
}

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFKD").replace(/\b(state|lga|local government( area)?)\b/g, " ").replace(/[^a-z0-9]+/g, "");
const ringCentre = (r: LngLat[]): LngLat => { const n = r.length || 1; return [Number((r.reduce((s, p) => s + p[0], 0) / n).toFixed(5)), Number((r.reduce((s, p) => s + p[1], 0) / n).toFixed(5))]; };

/** Approximate centre of an LGA (or of the state when the LGA is blank or not found), from the bundled boundaries. */
export function placeCentre(state: string | null | undefined, lga?: string | null): LngLat | null {
  const st = key(state) === "fct" || key(state) === "abuja" ? "federalcapitalterritory" : key(state);
  if (lga) {
    const l = key(lga).replace(/^portharcourt$/, "portharcourt");
    const hit = D.areas.find((a) => a.level === "lga" && key(a.name) === l && (!st || key(a.state) === st || (st === "federalcapitalterritory" && /abuja|fct|federal/.test(key(a.state)))))
      ?? D.areas.find((a) => a.level === "lga" && key(a.name).replace(/[^a-z]/g, "") === l.replace(/[^a-z]/g, ""));
    if (hit) return ringCentre(hit.ring);
  }
  if (!st) return null;
  const s = D.areas.find((a) => a.level === "state" && (key(a.name) === st || (st === "federalcapitalterritory" && /abuja|fct|federal/.test(key(a.name)))));
  return s ? ringCentre(s.ring) : null;
}
