import { notFound, redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { docVisible, getDoc, whoIs } from "@/lib/docs";
import { Markdown } from "@/lib/docs/render";
import { DocsShell } from "../DocsShell";
import { HashFlash } from "./HashFlash";
import { BackButton } from "@/components/ui/BackButton";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const d = getDoc((await params).slug);
  return { title: d && d.access === "public" ? d.title : "Docs" };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = getDoc(slug);
  if (!d) notFound();
  const v = await getViewer();
  if (!docVisible(d, whoIs(v))) { if (!v) redirect(`/login?next=/docs/${slug}`); redirect("/forbidden"); }
  return (
    <DocsShell v={v} active={slug}>
      <HashFlash />
      <article className="max-w-3xl" data-testid="doc-article">
        <div className="flex items-center gap-2"><BackButton fallback="/docs" label="Docs" className="-ml-1.5" /><h1 className="text-xl font-semibold">{d.title}</h1></div>
        {d.summary && <p className="mt-1 text-sm text-snow/60">{d.summary}</p>}
        <nav aria-label="On this page" className="mt-4 flex flex-wrap gap-1.5 text-xs">
          {d.sections.map((s) => <a key={s.id} href={`#${s.id}`} className="rounded-full bg-fg/5 px-2.5 py-1 text-snow/70 ring-1 ring-line hover:text-snow">{s.heading}</a>)}
        </nav>
        <div className="mt-6 space-y-8">
          {d.sections.map((s) => (
            <section key={s.id} id={s.id} data-k={s.heading} className="scroll-mt-20">
              <h2 className="mb-2 text-base font-semibold"><a href={`#${s.id}`} className="hover:underline">{s.heading}</a></h2>
              <Markdown md={s.md} />
            </section>
          ))}
        </div>
      </article>
    </DocsShell>
  );
}
