/**
 * Builds the assistant's site knowledge from the code (pages, section titles, form fields, buttons) plus the hand-written
 * guide in docs/assistant-knowledge.md. Run `npm run ai:knowledge` after changing pages; a test fails if the committed
 * index is out of date. Node-only (reads files); the app reads the generated index.json.
 */
import fs from "node:fs";
import path from "node:path";
import { anchorId } from "@/lib/anchors";
import { parseDoc, type Doc, type DocAccess } from "@/lib/docs/parse";

export type KField = { name: string; label: string };
export type KEntry = {
  id: string; kind: "page" | "section" | "guide" | "doc";
  route: string; anchor: string | null; title: string; page: string;
  text: string; fields?: KField[]; buttons?: string[]; who?: string; steps?: string[]; keywords?: string[];
  /** Docs entries only: who may read it (same rule as the /docs pages). */
  access?: DocAccess; pages?: string[];
};

const APP = "src/app";
const SKIP = /^\/(api|ticket\/\[id\]\/print|pay\/mock|forbidden|app\/\[slug\])/;

function routeOf(dir: string) {
  const r = "/" + path.relative(APP, dir).split(path.sep).filter((p) => !p.startsWith("(")).join("/");
  return r === "/." ? "/" : r.replace(/\/$/, "") || "/";
}
const clean = (s: string) => s.replace(/\{[^}]*\}/g, " ").replace(/&apos;|&rsquo;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** Files that make up one page: page.tsx and sibling components in the same folder (not child routes). */
function pageFiles(dir: string) {
  return fs.readdirSync(dir).filter((f) => /\.tsx$/.test(f) && f !== "layout.tsx" && f !== "loading.tsx" && f !== "error.tsx").sort().map((f) => path.join(dir, f));
}

/** Titles for pages whose heading is dynamic. */
const PAGE_TITLES: Record<string, string> = {
  "/": "Live map", "/control": "Control room", "/park": "Park: new departures", "/driver": "Driver", "/app/agency": "Agency room", "/app/park": "Park arrivals",
  "/app/driver": "Driver app", "/app/passenger": "Passenger app", "/app/agent": "Agent app", "/admin/orgs/[id]": "Organisation details", "/incidents/[id]": "Incident",
  "/park/trips/[id]": "Trip boarding", "/book/[tripId]": "Book a seat", "/book/done": "Booking result", "/ticket/[id]": "Ticket", "/status/[code]": "Trip status",
  "/trips/[id]/manifest": "Manifest", "/admin/corridors": "Risk zones and advisories",
};

export function scanPage(route: string, sources: string[]): KEntry[] {
  const src = sources.join("\n");
  const title = PAGE_TITLES[route] ?? clean(/AdminPage[^>]*?\btitle="([^"]+)"/.exec(src)?.[1] ?? /<h1[^>]*>([^<{]+)</.exec(src)?.[1] ?? route);
  const out: KEntry[] = [];
  // Sections: <Panel title="..."> (id = anchorId(title)) or an explicit id="..." on a section/form/div with data-k="Label".
  type Sec = { at: number; title: string; anchor: string };
  const secs: Sec[] = [];
  for (const m of src.matchAll(/<Panel\b[^>]*?\btitle="([^"]+)"(?:[^>]*?\bid="([^"]+)")?/g)) secs.push({ at: m.index!, title: clean(m[1]!), anchor: m[2] ?? anchorId(m[1]!) });
  for (const m of src.matchAll(/<(?:section|form|div|details|aside|fieldset|main)\b[^>]*?\bid="([a-z][a-z0-9-]+)"[^>]*?\bdata-k="([^"]+)"/g)) secs.push({ at: m.index!, title: clean(m[2]!), anchor: m[1]! });
  secs.sort((a, b) => a.at - b.at);
  const sectionAt = (i: number) => { let s: Sec | null = null; for (const x of secs) if (x.at <= i) s = x; return s; };
  const fields = new Map<string, KField[]>();
  for (const m of src.matchAll(/<(?:input|select|textarea|StatePicker|StateLgaPicker|StateMultiPicker)\b([^>]*?)\/?>/g)) {
    const a = m[1]!;
    const name = /\bname="([A-Za-z_][\w]*)"/.exec(a)?.[1];
    if (!name || /\btype="hidden"/.test(a) || /^(id|tenantId|next|csrf)$/.test(name)) continue;
    const label = clean(/\b(?:placeholder|title|aria-label|label)="([^"]+)"/.exec(a)?.[1] ?? name.replace(/([A-Z])/g, " $1").toLowerCase());
    const s = sectionAt(m.index!);
    const k = s?.anchor ?? "";
    const list = fields.get(k) ?? [];
    if (!list.some((f) => f.name === name)) list.push({ name, label });
    fields.set(k, list);
  }
  const buttons = new Map<string, string[]>();
  for (const m of src.matchAll(/<button\b[^>]*>\s*(?:<[^>]+\/>\s*)?([A-Z][A-Za-z ,'&-]{2,40})\s*</g)) {
    const s = sectionAt(m.index!); const k = s?.anchor ?? "";
    const list = buttons.get(k) ?? []; const t = clean(m[1]!);
    if (!list.includes(t)) list.push(t);
    buttons.set(k, list);
  }
  const pageFields = fields.get("") ?? [];
  out.push({ id: `page:${route}`, kind: "page", route, anchor: null, title, page: title, text: [title, ...secs.map((s) => s.title)].join(" · "), fields: pageFields.length ? pageFields : undefined, buttons: buttons.get("")?.slice(0, 12) });
  const seen = new Set<string>();
  for (const s of secs) {
    if (seen.has(s.anchor)) continue; seen.add(s.anchor);
    const f = fields.get(s.anchor);
    out.push({ id: `section:${route}#${s.anchor}`, kind: "section", route, anchor: s.anchor, title: s.title, page: title, text: [s.title, title, ...(f ?? []).map((x) => x.label)].join(" · "), fields: f, buttons: buttons.get(s.anchor)?.slice(0, 12) });
  }
  return out;
}

/** Hand-written guide: "## Title" blocks with `link:`, `who:`, `keywords:` lines, prose and numbered steps. */
export function parseGuide(md: string): KEntry[] {
  const out: KEntry[] = [];
  for (const block of md.split(/^## /m).slice(1)) {
    const lines = block.split("\n");
    const title = lines.shift()!.trim();
    let link = "", who = "", keywords: string[] = [];
    const steps: string[] = [], prose: string[] = [];
    for (const l of lines) {
      const t = l.trim();
      if (!t || t.startsWith("<!--")) continue;
      if (t.startsWith("link:")) link = t.slice(5).trim();
      else if (t.startsWith("who:")) who = t.slice(4).trim();
      else if (t.startsWith("keywords:")) keywords = t.slice(9).split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
      else if (/^\d+\.\s/.test(t)) steps.push(t.replace(/^\d+\.\s+/, ""));
      else prose.push(t);
    }
    if (!link.startsWith("/")) continue;
    const [route, anchor] = link.split("#");
    out.push({ id: `guide:${anchorId(title)}`, kind: "guide", route: route!, anchor: anchor ?? null, title, page: title, text: [title, ...prose].join(" "), who: who || undefined, steps: steps.length ? steps : undefined, keywords });
  }
  return out;
}

/** The in-app docs: docs/site/*.md (front matter + sections). */
export function buildDocs(root = process.cwd()): Doc[] {
  const dir = path.join(root, "docs/site");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith("_")).sort().map((f) => parseDoc(f.replace(/\.md$/, ""), fs.readFileSync(path.join(dir, f), "utf8"))).sort((a, b) => a.order - b.order);
}
/** One entry per doc and per section, so the assistant can cite /docs/<slug>#<anchor>. */
export function docEntries(docs: Doc[]): KEntry[] {
  return docs.flatMap((d) => [
    { id: `doc:${d.slug}`, kind: "doc" as const, route: `/docs/${d.slug}`, anchor: null, title: d.title, page: d.title, text: `${d.title}. ${d.summary}`, access: d.access, pages: d.pages },
    ...d.sections.map((s) => ({ id: `doc:${d.slug}#${s.id}`, kind: "doc" as const, route: `/docs/${d.slug}`, anchor: s.id, title: s.heading, page: d.title, text: `${s.heading}. ${s.text}`.slice(0, 700), access: d.access, pages: d.pages })),
  ]);
}

export function buildKnowledge(root = process.cwd()): { source: string; entries: KEntry[] } {
  const app = path.join(root, APP);
  const entries: KEntry[] = [];
  const walk = (dir: string) => {
    if (fs.existsSync(path.join(dir, "page.tsx"))) {
      const route = routeOf(path.relative(root, dir));
      if (!SKIP.test(route)) entries.push(...scanPage(route, pageFiles(dir).map((f) => fs.readFileSync(f, "utf8"))));
    }
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && d.name !== "api") walk(path.join(dir, d.name));
  };
  walk(app);
  const guide = path.join(root, "docs/assistant-knowledge.md");
  if (fs.existsSync(guide)) entries.push(...parseGuide(fs.readFileSync(guide, "utf8")));
  entries.push(...docEntries(buildDocs(root)));
  entries.sort((a, b) => a.id.localeCompare(b.id));
  return { source: "Generated by scripts/build-knowledge.ts from src/app/**/page.tsx (section titles, fields, buttons) docs/assistant-knowledge.md and docs/site/*.md. Do not edit by hand.", entries };
}
