import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { agencyIncidents } from "@/lib/agency";
import { TRIGGER_LABEL } from "@/lib/incidents";
import { publishedBriefs } from "@/lib/ai/brief";
import type { Trigger } from "@/lib/rules";
import { nearestTown } from "@/lib/towns";
import { AppShell, appMetadata, Card, Empty } from "@/components/app/AppShell";
import { AgencyAck } from "./AgencyAck";
import { appSignOut } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("agency");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

/** Agency room on a phone: only incidents shared with this agency (handoff or automatic feed), incident-scoped and time-limited. */
export default async function AgencyApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await getActiveViewer();
  if (!v || !canUseApp(v, "agency")) redirect("/app/agency/login");
  const sp = await searchParams;
  const tab = sp.tab ?? "alerts";
  const paging = await pagingFor(v, sp);
  if (tab === "me") {
    return (
      <AppShell slug="agency" tab="me" title="Me">
        <Card><p className="text-lg font-semibold">{v.user.displayName}</p><p className="text-sm text-snow/55">{v.memberships.filter((m) => m.role === "agency_officer").map((m) => m.tenantName).join(", ")}</p></Card>
        <form action={appSignOut.bind(null, "agency")}><button className="btn btn-ghost w-full">Sign out</button></form>
      </AppShell>
    );
  }
  const rows = await agencyIncidents(v);
  const active = rows.filter((r) => ["open", "acknowledged", "confirmed"].includes(r.i.status));
  const briefs = await publishedBriefs(rows.map((r) => r.i.id)).catch(() => new Map<string, string>());
  return (
    <AppShell slug="agency" tab="alerts" title="Shared incidents" badge={{ alerts: active.filter((r) => !r.g.ackAt).length }}>
      <AutoRefresh seconds={15} />
      {rows.length === 0 && <Empty>Nothing shared with you.</Empty>}
      {pageSlice(rows, paging).map(({ g, i, plate, operator }) => (
        <div key={i.id} className={`rounded-2xl p-4 ring-1 ${!g.ackAt && active.some((a) => a.i.id === i.id) ? "bg-alert/10 ring-alert/40" : "bg-fg/[0.04] ring-fg/10"}`} data-testid="agency-incident">
          <div className="flex items-start justify-between gap-2">
            <div><b>{TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger}</b><p className="text-xs text-snow/55">{plate} · {operator} · {i.lat != null && i.lon != null ? `near ${nearestTown([i.lon, i.lat]).name}` : "location pending"}</p></div>
            <span className={`pill shrink-0 capitalize ${i.severity === "high" ? "bg-alert/25 text-alert" : "bg-amber/20 text-amber"}`}>{i.status}</span>
          </div>
          {briefs.get(i.id) && <p className="mt-2 whitespace-pre-line rounded-lg bg-fg/[0.05] p-2 text-xs text-snow/80" data-ai="agency-brief"><b className="block text-[11px] uppercase tracking-wide text-snow/50">Brief</b>{briefs.get(i.id)}</p>}
          <p className="mt-2 text-xs text-snow/45">{hhmm(i.createdAt)} WAT · {g.source === "auto" ? "automatic feed" : "handed over"}{g.ackAt ? ` · acknowledged ${hhmm(g.ackAt)}` : ""}</p>
          <div className="mt-3 flex gap-2">
            {!g.ackAt && active.some((a) => a.i.id === i.id) && <AgencyAck id={i.id} />}
            <Link href={`/incidents/${i.id}`} className="btn btn-ghost flex-1">Open · dispatch · comms</Link>
          </div>
        </div>
      ))}
      <Pagination total={rows.length} page={paging.page} size={paging.size} />
    </AppShell>
  );
}
