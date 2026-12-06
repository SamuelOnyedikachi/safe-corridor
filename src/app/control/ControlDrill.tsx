"use client";
import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { LiveSnapshot } from "@/lib/live";
import { NavIcon } from "@/components/nav/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { useClientPaging } from "@/lib/client/pageSize";
import { pageSlice } from "@/lib/paging";

type Trip = LiveSnapshot["trips"][number];
type Inc = LiveSnapshot["incidents"][number];
type Adv = NonNullable<LiveSnapshot["advisories"]>[number];
export type CardKey = "road" | "boarding" | "alerts" | "stale" | "advisories";

export const CARD_META: Record<CardKey, { label: string; icon: string }> = {
  road: { label: "On the road", icon: "Bus" }, boarding: { label: "Boarding", icon: "Users" }, alerts: { label: "Open alerts", icon: "Siren" },
  stale: { label: "Signal stale", icon: "Radio" }, advisories: { label: "Advisories", icon: "TriangleAlert" },
};

const ago = (iso: string | null, now: number) => {
  if (!iso) return "no signal yet";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const lagos = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

type Detail = { type: "trip"; id: string } | { type: "incident"; id: string } | { type: "advisory"; id: string } | null;

/** The list behind a control-room figure, in a drawer over the map. A row opens its detail; the chevron goes back to the list. Uses only what this room's snapshot already allows. */
export function ControlDrill({ card, onClose, trips, incidents, advisories, now, onShowTrip, onShowIncident, onShowAdvisory }: {
  card: CardKey; onClose: () => void; trips: Trip[]; incidents: Inc[]; advisories: Adv[]; now: number;
  onShowTrip: (t: Trip) => void; onShowIncident: (i: Inc) => void; onShowAdvisory: (a: Adv) => void;
}) {
  const [detail, setDetail] = useState<Detail>(null);
  const pg = useClientPaging(card);
  const meta = CARD_META[card];
  const total = card === "alerts" ? incidents.length : card === "advisories" ? advisories.length : trips.length;
  const tripPage = useMemo(() => pageSlice(trips, { page: pg.page, size: pg.size, offset: 0 }), [trips, pg.page, pg.size]);
  const incPage = useMemo(() => pageSlice(incidents, { page: pg.page, size: pg.size, offset: 0 }), [incidents, pg.page, pg.size]);
  const advPage = useMemo(() => pageSlice(advisories, { page: pg.page, size: pg.size, offset: 0 }), [advisories, pg.page, pg.size]);

  const tripD = detail?.type === "trip" ? trips.find((t) => t.id === detail.id) : null;
  const incD = detail?.type === "incident" ? incidents.find((i) => i.id === detail.id) : null;
  const advD = detail?.type === "advisory" ? advisories.find((a) => a.id === detail.id) : null;
  const inDetail = !!(tripD || incD || advD);

  return (
    <div data-testid="control-drill" data-card={card} className="sc-fade absolute left-1/2 top-[132px] z-20 flex max-h-[min(70vh,560px)] w-[min(600px,94%)] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-night/95 text-snow shadow-2xl ring-1 ring-line backdrop-blur">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        {inDetail && <button type="button" onClick={() => setDetail(null)} data-testid="drill-back" className="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-1 text-sm text-snow/70 hover:bg-fg/5 hover:text-snow"><ChevronLeft className="h-4 w-4" aria-hidden />Back</button>}
        <NavIcon name={meta.icon} size="sm" active />
        <b className="text-sm">{meta.label}</b>
        <span className="pill bg-fg/5 text-snow/60 tabular">{total}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto rounded-lg p-1 text-snow/50 hover:bg-fg/5 hover:text-snow"><X className="h-4 w-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tripD && <TripDetail t={tripD} now={now} onShow={() => { onShowTrip(tripD); onClose(); }} />}
        {incD && <IncidentDetail i={incD} onShow={() => { onShowIncident(incD); onClose(); }} />}
        {advD && <AdvisoryDetail a={advD} onShow={() => { onShowAdvisory(advD); onClose(); }} />}
        {!inDetail && (total === 0 ? <p className="p-6 text-center text-sm text-snow/50">Nothing here.</p> : (
          <ul>
            {(card === "alerts" ? incPage.map((i) => (
              <Row key={i.id} onClick={() => setDetail({ type: "incident", id: i.id })}
                title={<><span className={`mr-2 inline-block h-2 w-2 rounded-full ${i.severity === "high" ? "bg-alert" : i.severity === "medium" ? "bg-amber" : "bg-mute"}`} />{i.label}</>}
                sub={`${i.tripCode ?? "—"} · ${i.plate} · ${i.operator}`} end={lagos(i.createdAt)} />
            )) : card === "advisories" ? advPage.map((a) => (
              <Row key={a.id} onClick={() => setDetail({ type: "advisory", id: a.id })}
                title={<><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: a.color }} />{a.title}</>}
                sub={`${a.kind.replace(/_/g, " ")}${a.area ? ` · ${a.area}` : ""}`} end={a.severity} />
            )) : tripPage.map((t) => (
              <Row key={t.id} onClick={() => setDetail({ type: "trip", id: t.id })}
                title={<><b className="tabular">{t.code}</b><span className="ml-2 text-snow/50">{t.plate}</span></>}
                sub={`${t.origin} → ${t.destination} · ${t.operator}`} end={card === "stale" ? ago(t.lastFixAt, now) : t.status} />
            )))}
          </ul>
        ))}
      </div>
      {!inDetail && total > 0 && <div className="px-3 pb-3"><Pagination total={total} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} className="!border-line" /></div>}
    </div>
  );
}

function Row({ title, sub, end, onClick }: { title: ReactNode; sub: string; end: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} data-testid="drill-row" className="flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-left hover:bg-slate2/40">
        <span className="min-w-0 flex-1"><span className="block truncate text-sm">{title}</span><span className="block truncate text-xs text-snow/55">{sub}</span></span>
        <span className="shrink-0 text-xs capitalize text-snow/55 tabular">{end}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-snow/30" aria-hidden />
      </button>
    </li>
  );
}
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-2 gap-3 p-4 text-sm">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-snow/50">{k}</dt><dd className="capitalize">{v}</dd></div>)}</dl>;
}
const actions = "flex flex-wrap gap-2 px-4 pb-4";
function TripDetail({ t, now, onShow }: { t: Trip; now: number; onShow: () => void }) {
  return (
    <>
      <div className="px-4 pt-4"><h3 className="text-lg font-semibold tabular">{t.code}</h3><p className="text-sm text-snow/70">{t.plate} · {t.origin} → {t.destination}</p></div>
      <Facts rows={[["Operator", t.operator], ["Status", t.status], ["Passengers", <span key="p" className="tabular">{t.passengers}</span>], ["Last signal", ago(t.lastFixAt, now)], ["Near", t.near ?? "—"], ["Speed", t.speed != null ? `${Math.round(t.speed)} km/h` : "—"]]} />
      <div className={actions}>
        <button type="button" onClick={onShow} className="btn btn-mint btn-sm">Show on map</button>
        <Link href={`/trips/${t.id}/manifest`} className="btn btn-ghost btn-sm">Manifest (audited)</Link>
      </div>
    </>
  );
}
function IncidentDetail({ i, onShow }: { i: Inc; onShow: () => void }) {
  return (
    <>
      <div className="px-4 pt-4"><h3 className="text-lg font-semibold">{i.label}</h3><p className="text-sm text-snow/70">{i.tripCode ?? "—"} · {i.plate} · {i.operator}</p></div>
      <Facts rows={[["Status", i.status], ["Severity", i.severity], ["Raised", `${lagos(i.createdAt)} WAT`], ["Room", i.owningRoom === "central" ? "Central room" : "Operator room"]]} />
      <div className={actions}>
        <button type="button" onClick={onShow} className="btn btn-mint btn-sm">Show on map</button>
        <Link href={`/incidents/${i.id}`} className="btn btn-alert btn-sm">Open alert</Link>
      </div>
    </>
  );
}
function AdvisoryDetail({ a, onShow }: { a: Adv; onShow: () => void }) {
  return (
    <>
      <div className="px-4 pt-4"><h3 className="text-lg font-semibold">{a.title}</h3><p className="text-sm capitalize text-snow/70">{a.kind.replace(/_/g, " ")}{a.area ? ` · ${a.area}` : ""}</p></div>
      <Facts rows={[["Severity", a.severity], ["Until", a.expiresAt ? `${lagos(a.expiresAt)} WAT` : "No end set"]]} />
      <div className={actions}><button type="button" onClick={onShow} className="btn btn-mint btn-sm">Show on map</button></div>
    </>
  );
}
