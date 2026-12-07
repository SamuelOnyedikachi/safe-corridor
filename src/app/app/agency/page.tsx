import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { redirect } from "next/navigation";
import { WrongRole } from "@/components/app/WrongRole";
import { gateApp } from "@/lib/appGate";
import { agencyIncidents } from "@/lib/agency";
import { agencyManifestList, manifestFeed } from "@/lib/manifestAccess";
import { ManifestFeed } from "@/components/manifest/ManifestFeed";
import { CorridorBadge } from "@/components/frsc/CorridorBadge";
import { frscCorridor } from "@/lib/frsc/corridors";
import { ManifestRequestForm } from "@/components/manifest/RequestForms";
import { SealedPdfLink } from "@/components/manifest/SealedPdfLink";
import { TRIGGER_LABEL } from "@/lib/incidents";
import { publishedBriefs } from "@/lib/ai/brief";
import type { Trigger } from "@/lib/rules";
import { nearestTown } from "@/lib/towns";
import { AppShell, appMetadata, Badge, Empty, ProfileCard, SettingsList, SignOutButton, ThemeToggle } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import { NavIcon } from "@/components/nav/Icon";
import { AgencyAck } from "./AgencyAck";
import { appSignOut } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("agency");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

/** Agency room on a phone: only incidents shared with this agency (handoff or automatic feed), incident-scoped and time-limited. */
export default async function AgencyApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const gate = await gateApp("agency");
  if (gate.kind === "login") redirect("/app?next=/app/agency");
  if (gate.kind === "wrong") return <WrongRole v={gate.v} attempted="agency" />;
  const v = gate.v;
  const sp = await searchParams;
  const tab = sp.tab ?? "alerts";
  const paging = await pagingFor(v, sp);
  if (tab === "me") {
    return (
      <AppChrome slug="agency" tab="me" title="Me">
        <ProfileCard slug="agency" name={v.user.displayName} detail={v.memberships.filter((m) => m.role === "agency_officer").map((m) => m.tenantName).join(", ")} />
        <SettingsList><ThemeToggle variant="row" /></SettingsList>
        <form action={appSignOut.bind(null, "agency")}><SignOutButton /></form>
      </AppChrome>
    );
  }

  if (tab === "manifests") {
    const filters = { q: sp.q, kind: sp.kind, status: sp.status, corridor: sp.corridor };
    const feed = await manifestFeed(v, filters);
    if (feed) {
      return (
        <AppChrome slug="agency" tab="manifests" title="Manifests">
          <p className="text-sm text-snow/60">Every public and private trip, with or without an incident. Convoys excluded.</p>
          <ManifestFeed rows={pageSlice(feed.rows, paging)} filters={filters} action="/app/agency" hidden={{ tab: "manifests" }} />
          <Pagination total={feed.rows.length} page={paging.page} size={paging.size} />
        </AppChrome>
      );
    }
    const list = await agencyManifestList(v);
    const pagingM = await pagingFor(v, sp);
    return (
      <AppChrome slug="agency" tab="manifests" title="Manifests">
        <p className="text-sm text-snow/60">{list.frsc ? "FRSC receives every departed trip’s manifest automatically." : "Open a granted or approved manifest, or request access to another trip."}</p>
        {list.rows.length === 0 && <Empty icon="ClipboardList" title="No departed trips">Nothing to show yet.</Empty>}
        {pageSlice(list.rows, pagingM).map((r) => (
          <section key={r.id} className="card p-4" data-testid="agency-manifest">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold">{r.code} · {r.origin} → {r.destination}</p>
                <p className="text-xs text-snow/55">{r.operator} · {r.plate} · {r.status}</p>
              </div>
              <Badge tone={r.access === "auto" || r.access === "approved" ? "ok" : r.access === "pending" ? "warn" : "mute"}>{r.access === "auto" ? "Auto" : r.access === "approved" ? "Approved" : r.access === "pending" ? "Pending" : "Request"}</Badge>
            </div>
            {(r.access === "auto" || r.access === "approved")
              ? <div className="mt-3 grid grid-cols-1 gap-2"><Link href={`/trips/${r.id}/manifest`} className="btn btn-soft">Open manifest</Link><SealedPdfLink tripId={r.id} closed className="btn btn-primary w-full" /></div>
              : r.access === "pending"
                ? <p className="mt-3 text-sm text-snow/60">Your request is waiting for review.</p>
                : <ManifestRequestForm tripId={r.id} />}
          </section>
        ))}
        <Pagination total={list.rows.length} page={pagingM.page} size={pagingM.size} />
      </AppChrome>
    );
  }
  const rows = await agencyIncidents(v);
  const active = rows.filter((r) => ["open", "acknowledged", "confirmed"].includes(r.i.status));
  const briefs = await publishedBriefs(rows.map((r) => r.i.id)).catch(() => new Map<string, string>());
  return (
    <AppChrome slug="agency" tab="alerts" title="Shared incidents" badge={{ alerts: active.filter((r) => !r.g.ackAt).length }}>
      <AutoRefresh seconds={15} />
      {rows.length === 0 && <Empty icon="ShieldCheck" title="All clear">Nothing is shared with your agency right now.</Empty>}
      {pageSlice(rows, paging).map(({ g, i, plate, operator }) => {
        const live = active.some((a) => a.i.id === i.id);
        const urgent = !g.ackAt && live;
        const high = i.severity === "high";
        return (
          <section key={i.id} className={`card p-4 ${urgent ? "!border-alert/45 shadow-[0_14px_34px_-22px_rgba(229,72,77,.8)]" : ""}`} data-testid="agency-incident">
            <div className="flex items-start gap-3">
              <NavIcon name="Siren" tint={urgent || high ? "alert" : live ? "amber" : undefined} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2"><b className="min-w-0 leading-snug">{TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger}</b><CorridorBadge label={frscCorridor(i.frscCorridor) ? `FRSC ${frscCorridor(i.frscCorridor)!.n}` : null} title={frscCorridor(i.frscCorridor)?.name} /><Badge tone={!live ? "mute" : high ? "alert" : "warn"} dot={urgent} className="ml-auto capitalize">{i.status.replace(/_/g, " ")}</Badge></div>
                <p className="mt-0.5 text-xs text-snow/55">{plate} · {operator} · {i.lat != null && i.lon != null ? `near ${nearestTown([i.lon, i.lat]).name}` : "location pending"}</p>
              </div>
            </div>
            {briefs.get(i.id) && <div className="mt-3 rounded-xl bg-fg/[0.04] p-3 text-xs leading-relaxed text-snow/80 ring-1 ring-fg/[0.06]" data-ai="agency-brief"><p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.08em] text-snow/50"><NavIcon name="FileText" size="sm" className="!h-4 !w-4 !bg-transparent" />Brief</p><p className="whitespace-pre-line">{briefs.get(i.id)}</p></div>}
            <p className="mt-3 flex items-center gap-1.5 text-xs text-snow/50"><NavIcon name="Clock" size="sm" className="!h-4 !w-4 !bg-transparent" />{hhmm(i.createdAt)} WAT · {g.source === "auto" ? "automatic feed" : "handed over"}{g.ackAt ? ` · acknowledged ${hhmm(g.ackAt)}` : ""}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {urgent && <AgencyAck id={i.id} />}
              <Link href={`/incidents/${i.id}`} className={`btn btn-soft ${urgent ? "" : "col-span-2"}`}>Open · dispatch · comms</Link>
            </div>
          </section>
        );
      })}
      <Pagination total={rows.length} page={paging.page} size={paging.size} />
    </AppChrome>
  );
}
