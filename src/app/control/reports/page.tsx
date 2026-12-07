import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { requireViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { MANUAL_TRIGGERS, TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { aiOn } from "@/lib/ai/config";
import { reportsFor } from "@/lib/ai/triage";
import { maskPii } from "@/lib/ai/mask";
import { AI_LABEL } from "@/lib/ai/shared";
import { reviewReportAction } from "@/app/admin/ai/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Field reports" };

const SRC: Record<string, string> = { driver: "Driver", passenger: "Passenger", clerk: "Clerk" };

/** Reports typed or spoken in the driver and passenger apps. AI suggests a type and severity; a person logs or dismisses each one. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || (isStaff(x) && x.memberships.some((m) => ["owner_admin", "control_operator", "central_operator"].includes(m.role))), "/control/reports");
  const sp = await searchParams;
  const all = sp.all === "1";
  const paging = await pagingFor(v, sp);
  const on = await aiOn("triage");
  const rows = await reportsFor(v, all ? "all" : "new");
  return (
    <AdminPage v={v} active="/control" icon="Inbox" title="Field reports" back={{ fallback: "/control", label: "Control room" }}
      actions={<div className="flex gap-2 text-sm"><Link href="/control" className="btn btn-ghost btn-sm">Control room</Link><Link href={all ? "/control/reports" : "/control/reports?all=1"} className="btn btn-ghost btn-sm">{all ? "New only" : "Show handled too"}</Link></div>}>
      {!on && <Panel><p className="text-sm text-snow/60">Report triage is off.</p></Panel>}
      <Panel title={all ? "All reports" : "New reports"} hint={`${rows.length}`}>
        {rows.length === 0 && <Empty>No {all ? "" : "new "}reports.</Empty>}
        <ul className="space-y-3">
          {pageSlice(rows, paging).map((r) => (
            <li key={r.id} className="rounded-lg bg-fg/5 p-3 text-sm" data-ai="report-row">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={r.source === "driver" ? "info" : "mute"}>{SRC[r.source] ?? r.source}{r.via === "voice" ? " · voice" : r.via === "assistant" ? " · assistant" : ""}</Badge>
                <span className="text-snow/60">{r.code ?? "no trip"}{r.plate ? ` · ${r.plate}` : ""}{r.operator ? ` · ${r.operator}` : ""}</span>
                <span className="ml-auto text-xs text-snow/45">{fmtWat(r.createdAt)} WAT</span>
                {r.status !== "new" && <Badge tone={r.status === "logged" ? "ok" : "mute"}>{r.status}</Badge>}
              </div>
              <p className="mt-2 whitespace-pre-line text-snow/90">{maskPii(r.text)}</p>
              {r.aiTrigger && (
                <p className="mt-2 text-xs text-amber"><span className="ai-pill mr-1">AI</span>{r.aiModel === "rules" ? "Keyword rules suggest" : AI_LABEL + ":"} <b>{TRIGGER_LABEL[r.aiTrigger as Trigger] ?? r.aiTrigger}</b>, <b>{r.aiSeverity}</b> severity{r.aiConfidence != null ? ` (confidence ${Math.round(r.aiConfidence * 100)}%)` : ""}. {r.aiSummary}</p>
              )}
              {r.status === "new" && (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <ActionForm action={reviewReportAction.bind(null, r.id)} className="flex flex-wrap items-end gap-2">
                    <select name="trigger" defaultValue={MANUAL_TRIGGERS.includes(r.aiTrigger as Trigger) ? r.aiTrigger! : "other"} className="dark-field !w-auto !py-1">{MANUAL_TRIGGERS.map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}</select>
                    <select name="severity" defaultValue={r.aiSeverity ?? "medium"} className="dark-field !w-auto !py-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
                    <button className="btn btn-alert btn-sm" disabled={!r.tripId}>Log as incident</button>
                    {!r.tripId && <span className="text-xs text-snow/45">No trip linked.</span>}
                  </ActionForm>
                  <ActionForm action={reviewReportAction.bind(null, r.id)}><input type="hidden" name="do" value="dismiss" /><button className="btn btn-ghost btn-sm">Dismiss</button></ActionForm>
                </div>
              )}
              {r.incidentId && <Link href={`/incidents/${r.incidentId}`} className="mt-2 inline-block text-xs underline">Open incident</Link>}
            </li>
          ))}
        </ul>
        <Pagination total={rows.length} page={paging.page} size={paging.size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}
