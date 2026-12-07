import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { AdminPage, Panel, Badge, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { aiOn, getAiSettings } from "@/lib/ai/config";
import { hotspotAction, refreshHotspotsAction } from "@/app/admin/ai/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hotspot suggestions" };

/** Clusters of past incidents outside existing risk zones. An admin approves (creates a corridor) or dismisses each one. */
export default async function HotspotsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || x.memberships.some((m) => m.role === "corridor_admin" || m.role === "central_operator"), "/admin/corridors/suggestions");
  const sp = await searchParams;
  const openPaging = await pagingFor(v, sp, "open"), donePaging = await pagingFor(v, sp, "decided");
  const on = await aiOn("hotspots");
  const s = await getAiSettings();
  const rows = await db.select().from(schema.hotspotSuggestions).orderBy(desc(schema.hotspotSuggestions.updatedAt)).limit(100);
  const open = rows.filter((r) => r.status === "suggested"), done = rows.filter((r) => r.status !== "suggested");
  return (
    <AdminPage v={v} active="/admin/corridors" icon="Flame" title="Hotspot suggestions" back={{ fallback: "/admin/corridors", label: "Risk zones" }}
      actions={<div className="flex gap-2"><Link href="/admin/corridors" className="btn btn-ghost btn-sm">Risk zones</Link>{on && <ActionForm action={refreshHotspotsAction} compact><button className="btn btn-ghost btn-sm">Recompute now</button></ActionForm>}</div>}>
      {!on && <Panel><p className="text-sm text-snow/60">Hotspot suggestions are off.</p></Panel>}
      <Panel title="Waiting for a decision" hint={`${open.length}`}>
        {open.length === 0 ? <Empty>No suggestions.</Empty> : (
          <ul className="space-y-3">
            {pageSlice(open, openPaging).map((h) => (
              <li key={h.id} className="rounded-lg bg-fg/5 p-3 text-sm" data-ai="hotspot-row">
                <div className="flex flex-wrap items-center gap-2"><b>{h.name}</b><Badge tone={h.severity === "high" ? "bad" : "warn"}>{h.severity}</Badge>{h.activeFromHour != null && <Badge tone="info">night only {h.activeFromHour}:00–{String(h.activeToHour).padStart(2, "0")}:00</Badge>}<span className="ml-auto text-xs text-snow/45">updated {fmtWat(h.updatedAt)} WAT</span></div>
                <p className="mt-1 text-snow/70">{h.explanation}</p>
                <p className="mt-1 text-xs text-snow/45">Centre {h.center[1].toFixed(4)}, {h.center[0].toFixed(4)} · <a className="underline" target="_blank" href={`/?lat=${h.center[1]}&lon=${h.center[0]}&z=10`}>view on map</a></p>
                <div className="mt-2 flex gap-2">
                  <ActionForm action={hotspotAction.bind(null, h.id, "approve")} confirm="Create a risk zone? Its alert rules apply immediately." compact><button className="btn btn-mint btn-sm">Approve as risk zone</button></ActionForm>
                  <ActionForm action={hotspotAction.bind(null, h.id, "dismiss")} compact><button className="btn btn-ghost btn-sm">Dismiss</button></ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination name="open" total={open.length} page={openPaging.page} size={openPaging.size} className="mt-3" />
      </Panel>
      {done.length > 0 && (
        <Panel title="Decided">
          <ul className="space-y-1 text-sm">{pageSlice(done, donePaging).map((h) => <li key={h.id} className="flex gap-2"><Badge tone={h.status === "approved" ? "ok" : "mute"}>{h.status}</Badge>{h.name}{h.decidedAt && <span className="text-xs text-snow/45">{fmtWat(h.decidedAt)}</span>}</li>)}</ul>
          <Pagination name="decided" total={done.length} page={donePaging.page} size={donePaging.size} className="mt-3" />
        </Panel>
      )}
    </AdminPage>
  );
}
