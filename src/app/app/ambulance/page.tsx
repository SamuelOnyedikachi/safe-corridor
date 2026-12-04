import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { crewJobs, OPEN_DISPATCH, STATUS_LABEL } from "@/lib/ambulance";
import { TRIGGER_LABEL } from "@/lib/incidents";
import type { Trigger } from "@/lib/rules";
import { AppShell, appMetadata, Card, Empty } from "@/components/app/AppShell";
import { AutoRefresh } from "@/components/AutoRefresh";
import { appSignOut } from "../actions";
import { JobActions } from "./JobCard";
import { AvailableSwitch } from "./Available";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("ambulance");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const SEV: Record<string, string> = { high: "bg-alert/20 text-[#FF8A8E]", medium: "bg-amber/15 text-amber", low: "bg-fg/10 text-snow/70" };

/** Ambulance crews: dispatch requests for their own service only, with the scene, people on board (a count) and nearest hospitals. */
export default async function AmbulanceApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await getActiveViewer();
  if (!v || !canUseApp(v, "ambulance")) redirect("/app/ambulance/login");
  const sp = await searchParams;
  const tab = sp.tab ?? "jobs";
  const paging = await pagingFor(v, sp);
  const { provider, jobs } = await crewJobs(v);
  if (tab === "me") {
    return (
      <AppShell slug="ambulance" tab="me" title="Me">
        <Card><p className="text-lg font-semibold">{v.user.displayName}</p><p className="text-sm text-snow/55">{provider?.orgName ?? "No ambulance service linked"}</p></Card>
        {provider && <Card><AvailableSwitch available={provider.available} /><p className="mt-2 text-xs text-snow/50">Base: {[provider.baseLga, provider.baseState].filter(Boolean).join(", ")} · covers {provider.coverageKm} km · {provider.units} unit(s).</p></Card>}
        <form action={appSignOut.bind(null, "ambulance")}><button className="btn btn-ghost w-full">Sign out</button></form>
      </AppShell>
    );
  }
  const open = jobs.filter((j) => OPEN_DISPATCH.includes(j.status));
  const past = jobs.filter((j) => !OPEN_DISPATCH.includes(j.status));
  const earlierPaging = await pagingFor(v, sp, "earlier");
  return (
    <AppShell slug="ambulance" tab="jobs" title="Requests" badge={{ jobs: open.filter((j) => j.status === "requested").length }}>
      <AutoRefresh seconds={15} />
      {!provider && <Empty>This account is not linked to a verified ambulance service.</Empty>}
      {provider && !provider.available && <p className="rounded-lg bg-amber/10 p-2 text-sm text-amber ring-1 ring-amber/30">You are marked not available (Me tab).</p>}
      {provider && open.length === 0 && <Empty>No requests right now.</Empty>}
      {pageSlice(open, paging).map((j) => (
        <Card key={j.id}>
          <div className="flex items-start justify-between gap-2" data-testid="ambulance-job">
            <div>
              <p className="font-semibold">{TRIGGER_LABEL[j.incident.trigger as Trigger] ?? j.incident.trigger}{j.incident.near ? ` near ${j.incident.near.name}, ${j.incident.near.state}` : ""}</p>
              <p className="text-xs text-snow/55">Raised {hhmm(j.incident.raisedAt)} WAT · {j.incident.onBoard ? `${j.incident.onBoard} on board` : "people on board not known"}{j.distanceM != null ? ` · ${(j.distanceM / 1000).toFixed(0)} km from your base` : ""}</p>
              {j.incident.at && <p className="text-xs text-snow/45 tabular">{j.incident.at[1].toFixed(5)}, {j.incident.at[0].toFixed(5)}</p>}
            </div>
            <span className={`pill ${SEV[j.incident.severity] ?? ""}`}>{j.incident.severity}</span>
          </div>
          <p className="mt-2 text-sm"><b>{STATUS_LABEL[j.status]}</b>{j.hospitalName ? ` · hospital: ${j.hospitalName}` : ""}</p>
          {j.note && <p className="mt-1 text-sm text-snow/70">Control room: {j.note}</p>}
          {j.hospitals.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {j.hospitals.map((h) => <li key={h.id} className="flex items-center justify-between gap-2"><span className="truncate">{h.name} <span className="text-xs text-snow/45">{(h.distanceM / 1000).toFixed(1)} km{h.verified ? " · verified" : ""}</span></span>{h.phone && <a href={`tel:${h.phone}`} className="btn btn-ghost btn-sm">Call</a>}</li>)}
            </ul>
          )}
          <div className="mt-3"><JobActions id={j.id} status={j.status} at={j.incident.at} hospitals={j.hospitals} /></div>
        </Card>
      ))}
      <Pagination total={open.length} page={paging.page} size={paging.size} />
      {past.length > 0 && (
        <Card>
          <p className="mb-2 text-sm font-semibold">Earlier</p>
          <ul className="space-y-1 text-sm">{pageSlice(past, earlierPaging).map((j) => <li key={j.id} className="flex justify-between gap-2"><span>{TRIGGER_LABEL[j.incident.trigger as Trigger] ?? j.incident.trigger}{j.incident.near ? `, ${j.incident.near.name}` : ""}</span><span className="text-xs text-snow/50">{STATUS_LABEL[j.status]} · {hhmm(j.createdAt)}</span></li>)}</ul>
          <Pagination name="earlier" total={past.length} page={earlierPaging.page} size={earlierPaging.size} className="mt-2" />
        </Card>
      )}
    </AppShell>
  );
}
