import Link from "next/link";
import { getViewer } from "@/lib/auth";
import { docsFor } from "@/lib/docs";
import { DocsShell } from "./DocsShell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Docs" };

export default async function DocsHome() {
  const v = await getViewer();
  const docs = docsFor(v);
  const areas = [...new Set(docs.map((d) => d.area))];
  return (
    <DocsShell v={v}>
      <h1 className="text-xl font-semibold">Docs</h1>
      <div className="mt-5 space-y-6">
        {areas.map((a) => (
          <section key={a} aria-label={a}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-snow/45">{a}</h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {docs.filter((d) => d.area === a).map((d) => (
                <li key={d.slug}><Link href={`/docs/${d.slug}`} className="sc-panel sc-lift block !p-3 hover:bg-fg/5"><span className="font-medium">{d.title}</span><span className="mt-0.5 block text-xs text-snow/55">{d.summary}</span></Link></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </DocsShell>
  );
}
