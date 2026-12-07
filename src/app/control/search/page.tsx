import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { requireViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Empty, fmtWat } from "@/components/admin/ui";
import { aiOn } from "@/lib/ai/config";
import { searchIncidents } from "@/lib/ai/search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ask the control room" };

const EXAMPLES = ["panic alerts near Lokoja last week", "high severity incidents this month", "breakdowns for Garden City Motors", "open security incidents near Okene"];

/** Natural-language search over incidents in the viewer's scope. The model only turns words into filters; the database does the rest. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || (isStaff(x) && x.memberships.some((m) => ["owner_admin", "control_operator", "central_operator", "agency_officer"].includes(m.role))), "/control/search");
  const sp = await searchParams;
  const paging = await pagingFor(v, sp);
  const q = (sp.q ?? "").trim().slice(0, 200);
  const on = await aiOn("nlSearch");
  const res = on && q ? await searchIncidents(v, q, { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" }) : null;
  const chips = res ? [
    ...res.f.triggers.map((t) => `type: ${t}`), ...res.f.severity.map((s) => `severity: ${s}`), ...res.f.status.map((s) => `status: ${s}`),
    res.f.sinceDays ? `last ${res.f.sinceDays} days` : null, res.place ? `within 60 km of ${res.place}` : res.f.near ? `place "${res.f.near}" not found` : null,
    res.operatorLabel ? `operator: ${res.operatorLabel}` : res.f.operator ? `operator "${res.f.operator}" not found` : null, res.f.text ? `text: "${res.f.text}"` : null,
  ].filter(Boolean) as string[] : [];
  return (
    <AdminPage v={v} active="/control" icon="Search" title="Ask in plain words" back={{ fallback: "/control", label: "Control room" }}
      actions={<Link href="/control" className="btn btn-ghost btn-sm">Control room</Link>}>
      {!on ? <Panel><p className="text-sm text-snow/60">Search is off.</p></Panel> : (
        <>
          <Panel>
            <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="e.g. panic alerts near Lokoja last week" className="dark-field flex-1" /><button className="btn btn-mint">Search</button></form>
            <div className="mt-2 flex flex-wrap gap-1.5">{EXAMPLES.map((e) => <Link key={e} href={`/control/search?q=${encodeURIComponent(e)}`} className="rounded-full bg-fg/5 px-2.5 py-1 text-xs text-snow/70 ring-1 ring-line">{e}</Link>)}</div>
          </Panel>
          {res && (
            <Panel title="Results" hint={`${res.rows.length}`} right={<span className="text-xs text-snow/50"><span className="ai-pill mr-1">AI</span>{res.ai ? "Filters from AI" : "Filters from keyword rules"}</span>}>
              <div className="mb-3 flex flex-wrap gap-1.5" data-ai="search-filters">{chips.length ? chips.map((c) => <Badge key={c} tone="info">{c}</Badge>) : <span className="text-xs text-snow/50">Showing recent incidents.</span>}</div>
              {res.rows.length === 0 && <Empty>No incidents match.</Empty>}
              <ul className="divide-y divide-line text-sm">
                {pageSlice(res.rows, paging).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className={`h-2 w-2 rounded-full ${r.severity === "high" ? "bg-alert" : r.severity === "medium" ? "bg-amber" : "bg-mute"}`} />
                    <Link href={`/incidents/${r.id}`} className="font-medium underline-offset-2 hover:underline">{r.label}</Link>
                    <span className="text-snow/55">{r.code ?? "—"} · {r.plate} · {r.operator}</span>
                    {r.km != null && <span className="text-xs text-snow/45">{Math.round(r.km)} km</span>}
                    <span className="ml-auto text-xs text-snow/45">{fmtWat(r.at)} WAT · {r.status.replace("_", " ")}</span>
                  </li>
                ))}
              </ul>
              <Pagination total={res.rows.length} page={paging.page} size={paging.size} className="mt-3" />
            </Panel>
          )}
        </>
      )}
    </AdminPage>
  );
}
