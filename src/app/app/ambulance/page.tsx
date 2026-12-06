import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { redirect } from "next/navigation";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { WrongRole } from "@/components/app/WrongRole";
import { gateApp } from "@/lib/appGate";
import { crewJobs, OPEN_DISPATCH, STATUS_LABEL } from "@/lib/ambulance";
import { TRIGGER_LABEL } from "@/lib/incidents";
import type { Trigger } from "@/lib/rules";
import { AppShell, appMetadata, Badge, Banner, Card, Empty, ProfileCard, SettingsList, SettingsRow, SignOutButton, ThemeToggle, type Tone } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import { NavIcon } from "@/components/nav/Icon";
import { AutoRefresh } from "@/components/AutoRefresh";
import { appSignOut } from "../actions";
import { JobActions } from "./JobCard";
import { AvailableSwitch } from "./Available";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("ambulance");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const SEV: Record<string, Tone> = { high: "alert", medium: "warn", low: "mute" };

/** Ambulance crews: dispatch requests for their own service only, with the scene, people on board (a count) and nearest hospitals. */
export default async function AmbulanceApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const gate = await gateApp("ambulance");
  if (gate.kind === "login") redirect("/app?next=/app/ambulance");
  if (gate.kind === "wrong") return <WrongRole v={gate.v} attempted="ambulance" />;
  const v = gate.v;
  const sp = await searchParams;
  const tab = sp.tab ?? "jobs";
  const paging = await pagingFor(v, sp);
  const { provider, jobs } = await crewJobs(v);
  if (tab === "me") {
    return (
      <AppChrome slug="ambulance" tab="me" title="Me">
        <ProfileCard slug="ambulance" name={v.user.displayName} detail={provider?.orgName ?? "No ambulance service linked"} />
        {provider && <section className="card p-4"><AvailableSwitch available={provider.available} /></section>}
        <SettingsList>
          {provider && <SettingsRow icon="MapPin" title="Base" detail={`${[provider.baseLga, provider.baseState].filter(Boolean).join(", ")} · covers ${provider.coverageKm} km · ${provider.units} unit(s)`} />}
          <ThemeToggle variant="row" />
        </SettingsList>
        <form action={appSignOut.bind(null, "ambulance")}><SignOutButton /></form>
      </AppChrome>
    );
  }
  const open = jobs.filter((j) => OPEN_DISPATCH.includes(j.status));
  const past = jobs.filter((j) => !OPEN_DISPATCH.includes(j.status));
  const earlierPaging = await pagingFor(v, sp, "earlier");
  return (
    <AppChrome slug="ambulance" tab="jobs" title="Requests" badge={{ jobs: open.filter((j) => j.status === "requested").length }}>
      <AutoRefresh seconds={15} />
      {!provider && <Empty icon="Ambulance" title="No service linked">This account is not linked to a verified ambulance service.</Empty>}
      {provider && !provider.available && <Banner tone="warn" icon="Radio" title="You are marked not available" action={<a href="/app/ambulance?tab=me" className="btn btn-sm btn-soft">Change in Me</a>} />}
      {provider && open.length === 0 && <Empty icon="Ambulance" title="No requests right now">New dispatch requests appear here.</Empty>}
      {pageSlice(open, paging).map((j) => (
        <section key={j.id} className={`card p-4 ${j.status === "requested" ? "!border-alert/45" : ""}`}>
          <div className="flex items-start gap-3" data-testid="ambulance-job">
            <NavIcon name="Siren" tint={j.status === "requested" ? "alert" : "amber"} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2"><p className="min-w-0 font-semibold leading-snug">{TRIGGER_LABEL[j.incident.trigger as Trigger] ?? j.incident.trigger}{j.incident.near ? ` near ${j.incident.near.name}, ${j.incident.near.state}` : ""}</p><Badge tone={SEV[j.incident.severity] ?? "mute"} className="ml-auto capitalize">{j.incident.severity}</Badge></div>
              <p className="mt-0.5 text-xs text-snow/55">Raised {hhmm(j.incident.raisedAt)} WAT · {j.incident.onBoard ? `${j.incident.onBoard} on board` : "people on board not known"}{j.distanceM != null ? ` · ${(j.distanceM / 1000).toFixed(0)} km from your base` : ""}</p>
              {j.incident.at && <p className="text-xs text-snow/45 tabular">{j.incident.at[1].toFixed(5)}, {j.incident.at[0].toFixed(5)}</p>}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-fg/[0.04] px-3 py-2.5 text-sm"><Badge tone={j.status === "requested" ? "alert" : "info"} dot>{STATUS_LABEL[j.status]}</Badge>{j.hospitalName && <span className="text-snow/70">Hospital: {j.hospitalName}</span>}</div>
          {j.note && <p className="mt-2 text-sm text-snow/75"><span className="text-snow/50">Control room:</span> {j.note}</p>}
          {j.hospitals.length > 0 && (
            <ul className="mt-3 divide-y divide-fg/[0.06] text-sm">
              {j.hospitals.map((h) => <li key={h.id} className="flex items-center gap-3 py-2"><NavIcon name="Hospital" size="sm" /><span className="min-w-0 flex-1"><span className="block truncate">{h.name}</span><span className="text-xs text-snow/45">{(h.distanceM / 1000).toFixed(1)} km{h.verified ? " · verified" : ""}</span></span>{h.phone && <a href={`tel:${h.phone}`} className="btn btn-sm btn-soft"><NavIcon name="Phone" size="sm" className="!h-4 !w-4 !bg-transparent" />Call</a>}</li>)}
            </ul>
          )}
          <div className="mt-3"><JobActions id={j.id} status={j.status} at={j.incident.at} hospitals={j.hospitals} /></div>
        </section>
      ))}
      <Pagination total={open.length} page={paging.page} size={paging.size} />
      {past.length > 0 && (
        <Card icon="History" title="Earlier">
          <ul className="divide-y divide-fg/[0.06] text-sm">{pageSlice(past, earlierPaging).map((j) => <li key={j.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0">{TRIGGER_LABEL[j.incident.trigger as Trigger] ?? j.incident.trigger}{j.incident.near ? `, ${j.incident.near.name}` : ""}</span><span className="shrink-0 text-xs text-snow/50">{STATUS_LABEL[j.status]} · {hhmm(j.createdAt)}</span></li>)}</ul>
          <Pagination name="earlier" total={past.length} page={earlierPaging.page} size={earlierPaging.size} className="mt-2" />
        </Card>
      )}
    </AppChrome>
  );
}
