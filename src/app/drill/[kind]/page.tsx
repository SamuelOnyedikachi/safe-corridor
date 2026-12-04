import Link from "next/link";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/guard";
import { homeFor } from "@/lib/permissions";
import { isDrillKind } from "@/lib/drill";
import { runDrill } from "@/lib/drillQueries";
import { pagingFor } from "@/lib/paging.server";
import { AdminPage, Panel, Badge, Empty } from "@/components/admin/ui";
import { Pagination } from "@/components/ui/Pagination";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";
export const metadata = { title: "Details" };

/** The list behind a number: filtered by the URL, limited to what the viewer may see, 25 rows a page by default. */
export default async function DrillPage({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { kind } = await params;
  const sp = await searchParams;
  const v = await requireViewer(undefined, `/drill/${kind}`);
  if (!isDrillKind(kind)) redirect(homeFor(v));
  const paging = await pagingFor(v, sp);
  const r = await runDrill(v, kind, sp as Record<string, unknown>, paging);
  if (!r) redirect("/forbidden");
  const { size } = paging;
  return (
    <AdminPage v={v} title={r.title} icon={r.icon} wide>
      <div className="-mt-2 flex flex-wrap items-center gap-2" data-testid="drill-bar">
        <BackLink fallback={homeFor(v)} />
        <span className="pill bg-fg/5 text-snow/70 tabular" data-testid="drill-total">{r.total.toLocaleString("en-NG")} {r.total === 1 ? "item" : "items"}</span>
        {r.chips.map((c) => <Badge key={c} tone="info">{c}</Badge>)}
      </div>
      <Panel>
        {r.rows.length === 0 ? <Empty>{r.empty}</Empty> : (
          <div className="overflow-x-auto">
            <table className="sc-table" data-testid="drill-table">
              <thead><tr>{r.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {r.rows.map((row) => (
                  <tr key={row.id}>
                    {row.cells.map((c, i) => {
                      const inner = c.tone ? <Badge tone={c.tone}>{c.text}</Badge> : <span className={c.num ? "tabular" : ""}>{c.text}</span>;
                      if (i === 0 && row.href) return <td key={i}><Link href={row.href} className="font-medium text-mint hover:underline">{c.text}</Link></td>;
                      return <td key={i}>{c.href ? <Link href={c.href} data-drill="" className={c.tone ? "" : "font-medium text-mint hover:underline"}>{inner}</Link> : inner}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination total={r.total} page={r.page} size={size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}
