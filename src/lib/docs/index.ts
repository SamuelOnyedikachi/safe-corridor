import data from "./site-docs.json";
import type { Doc } from "./parse";
import type { Viewer } from "@/lib/auth";
import { allowedPages } from "@/lib/nav";

export type { Doc };
export const DOCS: Doc[] = (data as { docs: Doc[] }).docs;
export const getDoc = (slug: string) => DOCS.find((d) => d.slug === slug) ?? null;

/**
 * Who may read a doc. Public docs: everyone. Signed-in docs: any account. Staff docs list the pages they cover and are
 * visible to anyone who can open one of those pages (the same filter the AI assistant applies to its knowledge); the super admin reads all.
 */
export function docVisible(d: Pick<Doc, "access" | "pages">, who: { signedIn: boolean; isSuper: boolean; pages: string[] }) {
  if (d.access === "public") return true;
  if (!who.signedIn) return false;
  if (d.access === "signed-in" || who.isSuper) return true;
  return d.pages.some((p) => who.pages.includes(p));
}
export const whoIs = (v: Viewer | null) => ({ signedIn: !!v, isSuper: !!v?.isSuperAdmin, pages: v ? allowedPages(v).map((p) => p.href) : [] });
export const docsFor = (v: Viewer | null) => { const w = whoIs(v); return DOCS.filter((d) => docVisible(d, w)).sort((a, b) => a.order - b.order); };

export type DocHit = { slug: string; title: string; heading: string; id: string; snippet: string; score: number };
/** Small client-safe search over a (pre-filtered) doc list: title and heading weigh most, then body text. */
export function searchDocs(docs: Pick<Doc, "slug" | "title" | "sections">[], q: string, limit = 8): DocHit[] {
  const qt = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  if (!qt.length) return [];
  const out: DocHit[] = [];
  for (const d of docs) for (const s of d.sections) {
    const h = `${d.title} ${s.heading}`.toLowerCase(), t = s.text.toLowerCase();
    let score = 0;
    for (const w of qt) score += (h.includes(w) ? 3 : 0) + (t.includes(w) ? 1 : 0);
    if (!score || qt.some((w) => !h.includes(w) && !t.includes(w)) && score < qt.length * 2) continue;
    const at = Math.max(0, t.indexOf(qt.find((w) => t.includes(w)) ?? ""));
    out.push({ slug: d.slug, title: d.title, heading: s.heading, id: s.id, score, snippet: (s.text.slice(Math.max(0, at - 40), at + 120)).trim() });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
