import Link from "next/link";
import type { ReactNode } from "react";

/** Inline markdown: **bold**, *italic*, `code`, [text](href). No raw HTML is ever rendered. */
function inline(s: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0, n = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = `${key}${n++}`;
    if (m[2]) out.push(<strong key={k} className="font-semibold">{m[2]}</strong>);
    else if (m[3]) out.push(<em key={k}>{m[3]}</em>);
    else if (m[4]) out.push(<code key={k} className="rounded bg-fg/10 px-1 py-0.5 text-[.85em]">{m[4]}</code>);
    else {
      const href = m[6]!;
      const safe = /^(\/|#|https?:\/\/|mailto:)/.test(href) ? href : "#";
      out.push(safe.startsWith("/") || safe.startsWith("#")
        ? <Link key={k} href={safe} className="font-medium text-mint hover:underline">{m[5]}</Link>
        : <a key={k} href={safe} rel="noopener noreferrer" className="font-medium text-mint hover:underline">{m[5]}</a>);
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** Small markdown renderer for the docs: ### headings, paragraphs, bullet and numbered lists, > notes, tables, code blocks. */
export function Markdown({ md }: { md: string }) {
  const lines = md.split("\n");
  const els: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (!l.trim()) { i++; continue; }
    if (l.startsWith("```")) { const buf: string[] = []; i++; while (i < lines.length && !lines[i]!.startsWith("```")) buf.push(lines[i++]!); i++; els.push(<pre key={k++} className="overflow-x-auto rounded-xl bg-deep p-3 text-xs ring-1 ring-line"><code>{buf.join("\n")}</code></pre>); continue; }
    const h = /^(#{3,4}) (.+)$/.exec(l);
    if (h) { els.push(<h3 key={k++} className="mt-5 text-sm font-semibold">{inline(h[2]!)}</h3>); i++; continue; }
    if (l.startsWith("> ")) { const buf: string[] = []; while (i < lines.length && lines[i]!.startsWith("> ")) buf.push(lines[i++]!.slice(2)); els.push(<aside key={k++} className="rounded-xl border-l-2 border-mint bg-fg/5 px-3 py-2 text-sm text-snow/80">{inline(buf.join(" "))}</aside>); continue; }
    if (/^\|.*\|$/.test(l.trim())) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i]!.trim())) { const r = lines[i++]!.trim().slice(1, -1).split("|").map((c) => c.trim()); if (!r.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(r); }
      const [head, ...body] = rows;
      els.push(<div key={k++} className="overflow-x-auto"><table className="sc-table w-full text-sm"><thead><tr>{head!.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{body.map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const ul = /^[-*] /.test(l), ol = /^\d+\. /.test(l);
    if (ul || ol) {
      const items: string[] = [];
      while (i < lines.length && (ul ? /^[-*] /.test(lines[i]!) : /^\d+\. /.test(lines[i]!))) items.push(lines[i++]!.replace(ul ? /^[-*] / : /^\d+\. /, ""));
      const Tag = ul ? "ul" : "ol";
      els.push(<Tag key={k++} className={`space-y-1 pl-5 text-sm ${ul ? "list-disc" : "list-decimal"}`}>{items.map((t, j) => <li key={j}>{inline(t, `l${j}`)}</li>)}</Tag>);
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(```|#{3,4} |> |[-*] |\d+\. |\|)/.test(lines[i]!)) buf.push(lines[i++]!);
    els.push(<p key={k++} className="text-sm leading-relaxed text-snow/85">{inline(buf.join(" "))}</p>);
  }
  return <div className="space-y-3">{els}</div>;
}
