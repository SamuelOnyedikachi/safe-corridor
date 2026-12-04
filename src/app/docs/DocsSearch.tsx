"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { searchDocs } from "@/lib/docs";

type D = { slug: string; title: string; sections: { id: string; heading: string; text: string }[] };

/** Search across every doc this person may read (the list is filtered on the server before it reaches the browser). */
export function DocsSearch({ docs, autoFocus = false }: { docs: D[]; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => searchDocs(docs.map((d) => ({ ...d, sections: d.sections.map((s) => ({ ...s, md: "" })) })), q), [docs, q]);
  return (
    <div className="relative" data-testid="docs-search">
      <label className="relative block">
        <span className="sr-only">Search the docs</span>
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-snow/45" />
        <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} type="search" placeholder="Search the docs" className="dark-field !pl-9" />
      </label>
      {q.trim() && (
        <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-panel text-sm shadow-xl" data-testid="docs-results">
          {hits.length === 0 && <li className="px-3 py-2 text-snow/55">No matches.</li>}
          {hits.map((h) => (
            <li key={`${h.slug}#${h.id}`}>
              <Link href={`/docs/${h.slug}#${h.id}`} className="block px-3 py-2 hover:bg-fg/5">
                <span className="font-medium">{h.heading}</span><span className="ml-2 text-xs text-snow/45">{h.title}</span>
                <span className="mt-0.5 block truncate text-xs text-snow/55">{h.snippet}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
