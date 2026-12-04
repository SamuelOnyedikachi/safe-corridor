/** The assistant's site map at run time: role filtering and lexical ranking (embeddings are mixed in by embed.ts). */
import data from "./site-index.json";
import type { KEntry } from "./scan";
import type { NavItem } from "@/lib/nav";

export type { KEntry };
export const KNOWLEDGE: KEntry[] = (data as { entries: KEntry[] }).entries;

/** Only entries whose page this account can open (pages with ids in the path are never linked). */
export function knowledgeFor(allowed: Pick<NavItem, "href">[], entries: KEntry[] = KNOWLEDGE): KEntry[] {
  return entries.filter((e) => !e.route.includes("[") && allowed.some((a) => e.route === a.href || (a.href !== "/" && e.route.startsWith(a.href + "/"))));
}

const STOP = new Set("a an and are can do does for from get how i in is it me my of on or set the to up what where which who with you your".split(" "));
const stem = (w: string) => w.replace(/(ing|es|s)$/, "").replace(/licen[cs]e/, "licence");
export const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

export type KHit = { e: KEntry; score: number; href: string; field?: string };

/** Ranks entries for a question. Title and keywords weigh most, then field labels, then text. Returns a deep link per hit. */
export function rankKnowledge(q: string, entries: KEntry[], limit = 5): KHit[] {
  const qt = [...new Set(tokens(q))];
  if (!qt.length) return [];
  const out: KHit[] = [];
  for (const e of entries) {
    const title = new Set(tokens(e.title)), kw = new Set((e.keywords ?? []).flatMap(tokens)), text = new Set(tokens(e.text + " " + (e.steps ?? []).join(" ")));
    let s = 0;
    for (const t of qt) s += title.has(t) ? 3 : kw.has(t) ? 3 : text.has(t) ? 1 : 0;
    // Whole keyword phrases in the question count extra ("next of kin", "licence expiry").
    const ql = ` ${tokens(q).join(" ")} `;
    for (const k of e.keywords ?? []) if (k.includes(" ") && ql.includes(` ${tokens(k).join(" ")} `)) s += 3;
    if (!s) continue;
    if (e.kind === "guide") s += 1.5; else if (e.kind === "section") s += 0.5;
    // A field whose label covers the question better than the section → link straight to the field.
    let field: string | undefined;
    let best = 0;
    for (const f of e.fields ?? []) {
      const ft = new Set(tokens(f.label + " " + f.name.replace(/([A-Z])/g, " $1")));
      const m = qt.filter((t) => ft.has(t)).length;
      if (m > best && m >= Math.min(2, qt.length)) { best = m; field = f.name; }
    }
    if (field) s += best;
    const anchor = field ? `field-${field}` : e.anchor;
    out.push({ e, score: s, href: anchor ? `${e.route}#${anchor}` : e.route, field });
  }
  out.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return out.filter((h) => (seen.has(h.href) ? false : (seen.add(h.href), true))).slice(0, limit);
}
