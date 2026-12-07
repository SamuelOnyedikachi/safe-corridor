import Link from "next/link";
import type { ReactNode } from "react";
import { BookOpen } from "lucide-react";
import type { Viewer } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { Logo } from "@/components/Logo";
import { docsFor } from "@/lib/docs";
import { DocsSearch } from "./DocsSearch";

/** Docs layout: header (staff bar when signed in), sidebar by area with search, content. Only docs this person may read are listed. */
export function DocsShell({ v, active, children }: { v: Viewer | null; active?: string; children: ReactNode }) {
  const docs = docsFor(v);
  const areas = [...new Set(docs.map((d) => d.area))];
  return (
    <div className="min-h-screen bg-deep text-snow">
      {v ? <StaffHeader v={v} active="/docs" /> : (
        <header className="flex h-14 items-center gap-3 border-b border-fg/5 bg-night/95 px-4">
          <Link href="/" aria-label="Safe Corridor home"><Logo light className="text-[15px]" compactOnMobile /></Link>
          <Link href="/" className="ml-2 text-sm text-snow/70 hover:text-snow">Live map</Link>
          <Link href="/login" className="ml-auto text-sm font-medium text-mint">Staff sign in</Link>
        </header>
      )}
      <div className="mx-auto grid max-w-6xl gap-6 p-4 sm:p-6 lg:grid-cols-[250px_1fr]">
        <aside className="lg:sticky lg:top-6 lg:self-start" aria-label="Docs">
          <Link href="/docs" className="mb-3 flex items-center gap-2 text-sm font-semibold"><span className="sc-ico sc-ico-sm"><BookOpen /></span>Docs</Link>
          <DocsSearch docs={docs.map((d) => ({ slug: d.slug, title: d.title, sections: d.sections.map((s) => ({ id: s.id, heading: s.heading, text: s.text })) }))} />
          <nav className="mt-4 space-y-4 text-sm" aria-label="Docs pages">
            {areas.map((a) => (
              <div key={a}>
                <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-snow/40">{a}</p>
                <ul>{docs.filter((d) => d.area === a).map((d) => (
                  <li key={d.slug}><Link href={`/docs/${d.slug}`} aria-current={d.slug === active ? "page" : undefined} className={`block rounded-lg px-2 py-1 ${d.slug === active ? "bg-fg/10 font-medium" : "text-snow/70 hover:bg-fg/5 hover:text-snow"}`}>{d.title}</Link></li>
                ))}</ul>
              </div>
            ))}
            {!v && <p className="px-2 text-xs text-snow/45"><Link href="/login?next=/docs" className="text-mint hover:underline">Sign in</Link> for the guides for your role.</p>}
          </nav>
        </aside>
        <main data-sc-scroll="page" className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
