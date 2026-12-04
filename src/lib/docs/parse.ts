import { anchorId } from "@/lib/anchors";

export type DocAccess = "public" | "signed-in" | "staff";
export type DocSection = { id: string; heading: string; md: string; text: string };
export type Doc = { slug: string; title: string; area: string; order: number; access: DocAccess; pages: string[]; summary: string; body: string; sections: DocSection[] };

/** Plain text of a markdown fragment (for search and the assistant's index). */
export const plain = (md: string) => md
  .replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/^\s*[>#|*\-]+\s?/gm, " ").replace(/[*_|]/g, " ").replace(/\s+/g, " ").trim();

/**
 * One docs file: front matter (`title`, `area`, `order`, `access: public | signed-in | staff`, `pages: /a, /b` for staff docs, `summary`)
 * then markdown. Each `## Heading {#anchor}` is a section with a stable anchor (default: the slugged heading).
 */
export function parseDoc(slug: string, raw: string): Doc {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  const fm: Record<string, string> = {};
  for (const l of (m?.[1] ?? "").split("\n")) { const i = l.indexOf(":"); if (i > 0) fm[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const body = raw.slice(m?.[0].length ?? 0).trim();
  const sections: DocSection[] = [];
  for (const block of body.split(/^(?=## )/m)) {
    const h = /^## (.+?)(?:\s*\{#([a-z0-9-]+)\})?\s*$/m.exec(block.split("\n")[0]!);
    if (!h || !block.startsWith("## ")) continue;
    const md = block.split("\n").slice(1).join("\n").trim();
    sections.push({ id: h[2] ?? anchorId(h[1]!), heading: h[1]!.trim(), md, text: plain(md) });
  }
  const access = (fm.access as DocAccess) || "staff";
  return {
    slug, title: fm.title ?? slug, area: fm.area ?? "General", order: Number(fm.order ?? 100), access,
    pages: (fm.pages ?? "").split(",").map((p) => p.trim()).filter(Boolean), summary: fm.summary ?? "", body, sections,
  };
}
