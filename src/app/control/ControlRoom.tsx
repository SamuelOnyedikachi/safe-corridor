"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { Map as MlMap } from "maplibre-gl";
import MapView, { type LngLat, type MapVehicle } from "@/components/MapView";
import MapToolkit from "@/components/map/MapToolkit";
import type { MapClientConfig } from "@/lib/map/config";
import type { LiveSnapshot } from "@/lib/live";
import { ackIncident } from "@/app/incidents/actions";
import { LogIncidentForm } from "@/components/ops/LogIncidentForm";
import { MessageCompose } from "@/components/ops/MessageCompose";
import { useLive } from "@/lib/client/useLive";
import { Dock, useWidgetState, type Filters } from "@/components/live/Panels";
import { useMapPrefs, setMapStyle, setMarkers } from "@/lib/client/mapStyle";
import { KINDS } from "@/components/live/icons";

const CONTROL_STATES: Record<string, string> = { ok: "Normal", warn: "Warning", alert: "Alarm", stale: "No signal" };
const CONTROL_WIDGETS = [{ id: "stats", title: "Network stats", icon: "stats" }, { id: "legend", title: "Map legend", icon: "layers" }] as const;

type Trip = LiveSnapshot["trips"][number];
type Inc = LiveSnapshot["incidents"][number];

const STATE_DOT: Record<string, string> = { ok: "bg-safe", warn: "bg-amber", alert: "bg-alert", stale: "bg-mute" };
const ago = (iso: string | null, now: number) => {
  if (!iso) return "no signal yet";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const lagos = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

function Countdown({ deadline, now }: { deadline: string; now: number }) {
  const s = Math.round((new Date(deadline).getTime() - now) / 1000);
  if (s <= 0) return <span className="font-semibold text-alert">overdue</span>;
  return <span className="tabular">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

export default function ControlRoom({ config, initial, roomLabel }: { config: MapClientConfig; initial: LiveSnapshot; roomLabel: string }) {
  const { snap, conn, transport } = useLive(initial);
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState<"alerts" | "trips">(initial.incidents.length ? "alerts" : "trips");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [fit, setFit] = useState<LngLat[] | null>(null);
  const [pending, start] = useTransition();
  const search = useRef<HTMLInputElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const prefs = useMapPrefs();
  const widgets = useWidgetState("sc.widgets.control.v1");
  const [filters, setFilters] = useState<Filters>({ kinds: [], statuses: [], operator: "", routes: true, advisories: true });

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const key = (e: KeyboardEvent) => { if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && document.activeElement?.tagName !== "INPUT")) { e.preventDefault(); search.current?.focus(); } if (e.key === "Escape") setSel(null); };
    addEventListener("keydown", key);
    return () => { clearInterval(t); removeEventListener("keydown", key); };
  }, []);

  const trips = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? snap.trips.filter((t) => [t.code, t.plate, t.operator, t.route, t.near].some((x) => x?.toLowerCase().includes(s))) : snap.trips;
    const rank = { alert: 0, warn: 1, stale: 2, ok: 3 } as Record<string, number>;
    return [...list].sort((a, b) => rank[a.state] - rank[b.state] || (a.status === "departed" ? -1 : 1));
  }, [snap.trips, q]);
  const selected = snap.trips.find((t) => t.id === sel) ?? null;
  const aiX = snap.ai ?? { flags: { triage: false, nlSearch: false }, movement: [], eta: {}, reports: 0 };
  const moveBy = new Map(aiX.movement.map((m) => [m.tripId, m]));
  const shownTrip = (t: Trip) => (!filters.kinds.length || filters.kinds.includes(t.vehicleKind ?? "bus")) && (!filters.statuses.length || filters.statuses.includes(t.state)) && (!filters.operator || t.operator === filters.operator);
  const vehicles: MapVehicle[] = snap.trips.filter((t) => t.lat != null && t.lon != null && (shownTrip(t) || t.id === sel)).map((t) => ({ id: t.id, label: `${t.code} · ${t.plate}`, lat: t.lat!, lon: t.lon!, heading: t.heading, state: t.state as MapVehicle["state"], kind: t.vehicleKind ?? "bus" }));
  const operators = [...new Set(snap.trips.map((t) => t.operator))].sort();
  const openCount = snap.incidents.filter((i) => i.status === "open").length;
  const stats = [
    ["On the road", snap.trips.filter((t) => t.status === "departed").length, "text-snow"],
    ["Boarding", snap.trips.filter((t) => t.status === "boarding").length, "text-snow"],
    ["Open alerts", openCount, openCount ? "text-alert" : "text-snow"],
    ["Signal stale", snap.trips.filter((t) => t.status === "departed" && (!t.lastFixAt || now - new Date(t.lastFixAt).getTime() > 10 * 60_000)).length, "text-amber"],
    ["Advisories", (snap.advisories ?? []).length, (snap.advisories ?? []).length ? "text-amber" : "text-snow"],
  ] as const;

  const pick = (t: Trip) => { setSel(t.id); if (t.lat != null && t.lon != null) setFit([[t.lon, t.lat]]); else setFit(t.path as LngLat[]); };
  const pickInc = (i: Inc) => { if (i.tripId) setSel(i.tripId); if (i.lat != null && i.lon != null) setFit([[i.lon, i.lat]]); };

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside id="live-trips" data-k="Live trips and alarms" className="flex max-h-[42vh] w-full shrink-0 flex-col border-b border-line bg-panel text-snow md:max-h-none md:w-[360px] md:border-b-0 md:border-r">
        <div className="border-b border-line p-3">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-snow/50">{roomLabel}</span>
            <span className={`flex items-center gap-1.5 ${conn === "live" ? "text-safe" : "text-amber"}`}><span className={`h-1.5 w-1.5 rounded-full ${conn === "live" ? "bg-safe" : "bg-amber"}`} />{conn === "live" ? `Live · ${transport === "ws" ? "WebSocket" : "SSE"}` : "Reconnecting"}</span>
          </div>
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trip, plate, town  ( / )" className="dark-field" />
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-night p-1 text-sm font-semibold">
            <button onClick={() => setTab("alerts")} className={`rounded-md py-1.5 ${tab === "alerts" ? "bg-slate2" : "text-snow/60"}`}>Alerts {snap.incidents.length > 0 && <span className="ml-1 rounded-full bg-alert px-1.5 text-xs">{snap.incidents.length}</span>}</button>
            <button onClick={() => setTab("trips")} className={`rounded-md py-1.5 ${tab === "trips" ? "bg-slate2" : "text-snow/60"}`}>Trips <span className="ml-1 text-snow/50">{snap.trips.length}</span></button>
          </div>
          {(aiX.flags.triage || aiX.flags.nlSearch || aiX.movement.length > 0) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" data-ai="control-strip">
              {aiX.flags.triage && <Link href="/control/reports" className="rounded-md bg-night px-2 py-1 ring-1 ring-line hover:bg-slate2">Field reports {aiX.reports > 0 && <span className="ml-1 rounded-full bg-amber px-1.5 text-abyss">{aiX.reports}</span>}</Link>}
              {aiX.flags.nlSearch && <Link href="/control/search" className="rounded-md bg-night px-2 py-1 ring-1 ring-line hover:bg-slate2"><span aria-hidden>✦</span> Ask in plain words</Link>}
              {aiX.movement.length > 0 && <button onClick={() => setTab("trips")} className="rounded-md bg-amber/15 px-2 py-1 text-amber ring-1 ring-amber/30">{aiX.movement.length} unusual movement</button>}
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "alerts" ? (
            snap.incidents.length === 0 ? <p className="p-6 text-center text-sm text-snow/50">No active alerts. All trips are within their rules.</p> :
            snap.incidents.map((i) => (
              <div key={i.id} onClick={() => pickInc(i)} className={`cursor-pointer border-b border-line p-3 hover:bg-slate2/40 ${i.status === "open" ? "border-l-4 border-l-alert" : "border-l-4 border-l-amber"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${i.severity === "high" ? "bg-alert" : i.severity === "medium" ? "bg-amber" : "bg-mute"} ${i.status === "open" ? "pulse" : ""}`} /><b className="text-sm">{i.label}</b>{i.silent && <span className="pill bg-slate2 text-snow/70">silent</span>}</div>
                    <p className="mt-1 text-xs text-snow/60">{i.tripCode ?? "—"} · {i.plate} · {i.operator}</p>
                  </div>
                  <div className="text-right text-xs">
                    {i.status === "open" ? <><div className="text-snow/50">ack in</div><Countdown deadline={i.ackDeadline} now={now} /></> : <span className="pill bg-amber/20 capitalize text-amber">{i.status}</span>}
                  </div>
                </div>
                {(() => { const nb = (snap.nearby ?? []).filter((n) => n.incidentId === i.id); return nb.length > 0 && (
                  <p className="mt-1.5 text-xs text-[#FF9F43]" data-testid="cr-nearby">⚠ {nb.length} nearby vehicle{nb.length > 1 ? "s" : ""} warned · {nb.filter((n) => n.ackedAt).length} acknowledged</p>
                ); })()}
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <span className="text-snow/40">{lagos(i.createdAt)} WAT · {i.owningRoom === "central" ? "Central room" : "Operator room"}{i.escalationLevel > 0 ? ` · escalated ×${i.escalationLevel}` : ""}</span>
                  <span className="ml-auto flex gap-1">
                    {i.status === "open" && <button disabled={pending} onClick={(e) => { e.stopPropagation(); start(() => ackIncident(i.id)); }} className="btn btn-alert !px-2.5 !py-1 text-xs">Acknowledge</button>}
                    <Link onClick={(e) => e.stopPropagation()} href={`/incidents/${i.id}`} className="btn btn-ghost !px-2.5 !py-1 text-xs">Open</Link>
                  </span>
                </div>
              </div>
            ))
          ) : trips.map((t) => (
            <button key={t.id} onClick={() => pick(t)} className={`block w-full border-b border-line p-3 text-left hover:bg-slate2/40 ${sel === t.id ? "bg-slate2/60" : ""}`}>
              <div className="flex items-center gap-2 text-sm"><span className={`h-2 w-2 rounded-full ${STATE_DOT[t.state]}`} /><b className="tabular">{t.code}</b><span className="text-snow/50">{t.plate}</span>{t.warned && <span className="pill bg-[#FF9F43]/20 text-[#FF9F43]">warned</span>}<span className="ml-auto text-xs capitalize text-snow/50">{t.status}</span></div>
              <p className="mt-1 text-xs text-snow/70">{t.origin} → {t.destination} · {t.operator}</p>
              {moveBy.get(t.id) && <p className="mt-1 text-xs text-amber" data-ai="movement-tag"><span className="ai-pill mr-1">AI</span>Unusual movement: {moveBy.get(t.id)!.kind === "stop" ? "unexpected stop" : moveBy.get(t.id)!.kind === "slow" ? "much slower than usual" : "much faster than usual"}</p>}
              <div className="mt-2 flex items-center gap-2 text-xs text-snow/50">
                <div className="h-1 flex-1 overflow-hidden rounded bg-night"><div className="h-full bg-safe" style={{ width: `${Math.round((t.progress ?? 0) * 100)}%` }} /></div>
                <span>near {t.near}</span><span>· {ago(t.lastFixAt, now)}</span>
              </div>
            </button>
          ))}
        </div>
      </aside>
      <section id="control-map" data-k="Control room map" className="relative min-h-[58vh] min-w-0 flex-1 md:min-h-0">
        <MapView noteTop={64} config={config} data={{
          vehicles, corridors: (filters.advisories ? snap.corridors : []) as never,
          routes: filters.routes ? snap.trips.filter((t) => shownTrip(t) || t.id === sel).map((t) => ({ id: t.id, path: t.path as LngLat[], highlight: t.id === sel })) : snap.trips.filter((t) => t.id === sel).map((t) => ({ id: t.id, path: t.path as LngLat[], highlight: true })),
          points: [
            ...(snap.parks ?? []).map((pk) => ({ id: pk.id, lat: pk.lat, lon: pk.lon, label: pk.name, kind: "park" as const })),
            ...snap.incidents.filter((i) => i.lat != null && i.lon != null).map((i) => ({ id: i.id, lat: i.lat!, lon: i.lon!, label: i.label, kind: "incident" as const })),
            ...(snap.nearby ?? []).filter((n) => n.lat != null && n.lon != null).map((n) => ({ id: `n-${n.id}`, lat: n.lat!, lon: n.lon!, label: `${n.plate} warned`, kind: "nearby" as const })),
          ],
          shapes: { type: "FeatureCollection", features: (filters.advisories ? snap.advisories ?? [] : []).flatMap((a) => ((a.shapes as unknown as GeoJSON.FeatureCollection)?.features ?? []).map((f) => ({ ...f, properties: { ...f.properties, color: a.color } }))) },
        }} onVehicleClick={(id) => { setSel(id); setTab("trips"); }} fitTo={fit} onReady={setMap} />
        <MapToolkit map={map} storageKey="sc-tk-control" initialOpen={false} />
        {widgets.ready && !widgets.closed.includes("stats") && <div data-sc-avoid="stats" className="sc-fade pointer-events-none absolute left-1/2 top-3 z-10 hidden -translate-x-1/2 gap-2 lg:flex">
          {stats.map(([l, n, c]) => (
            <div key={l} className="rounded-lg bg-night/90 px-3 py-2 ring-1 ring-line backdrop-blur"><div className={`text-lg font-semibold leading-none tabular ${c}`}>{n}</div><div className="mt-1 text-[11px] text-snow/50">{l}</div></div>
          ))}
        </div>}
        {widgets.ready && !widgets.closed.includes("legend") && (
          <div data-sc-avoid="legend" data-sc-widget className="sc-fade absolute bottom-14 left-3 z-10 hidden rounded-xl bg-night/90 px-3 py-2 text-[11px] text-snow/70 shadow-xl ring-1 ring-line backdrop-blur md:block" data-testid="control-legend">
            <div className="mb-1 flex items-center justify-between gap-3"><b className="text-snow/90">Legend</b><button onClick={() => widgets.close("legend")} className="text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button></div>
            {Object.entries(CONTROL_STATES).map(([k, l]) => <div key={k} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${STATE_DOT[k]}`} />{l}</div>)}
            <div className="mt-1 flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-alert ring-2 ring-alert/30" />Incident</div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-snow/70" />{prefs.markers === "realistic" ? "Park (building icon)" : "Park"}</div>
          </div>
        )}
        <Dock style={prefs.style} setStyle={setMapStyle} filters={filters} setFilters={setFilters} operators={operators} widgets={widgets} markers={prefs.markers} setMarkers={setMarkers}
          kinds={KINDS} statuses={CONTROL_STATES} widgetList={CONTROL_WIDGETS} className="!bottom-4" />
        {selected && (
          <div className="absolute right-3 top-3 z-10 w-[320px] rounded-xl bg-night/95 p-4 text-snow shadow-2xl ring-1 ring-line">
            <div className="flex items-start justify-between">
              <div><p className="text-xs text-snow/50">{selected.operator}</p><h2 className="text-lg font-semibold tabular">{selected.code}</h2><p className="text-sm text-snow/70">{selected.plate} · {selected.origin} → {selected.destination}</p></div>
              <button onClick={() => setSel(null)} className="text-snow/50 hover:text-snow" aria-label="Close">✕</button>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-snow/50">Status</dt><dd className="capitalize">{selected.status}</dd></div>
              <div><dt className="text-xs text-snow/50">Last signal</dt><dd>{ago(selected.lastFixAt, now)}</dd></div>
              <div><dt className="text-xs text-snow/50">Speed</dt><dd className="tabular">{selected.speed != null ? `${Math.round(selected.speed)} km/h` : "—"}</dd></div>
              <div><dt className="text-xs text-snow/50">Off route</dt><dd className={`tabular ${(selected.offRouteM ?? 0) > 1000 ? "text-amber" : ""}`}>{selected.offRouteM != null ? `${selected.offRouteM} m` : "—"}</dd></div>
              <div><dt className="text-xs text-snow/50">Near</dt><dd>{selected.near}</dd></div>
              <div><dt className="text-xs text-snow/50">Passengers</dt><dd className="tabular">{selected.passengers}</dd></div>
            </dl>
            <div className="mt-3 h-1.5 overflow-hidden rounded bg-slate2"><div className="h-full bg-safe" style={{ width: `${Math.round((selected.progress ?? 0) * 100)}%` }} /></div>
            <p className="mt-1 text-right text-xs text-snow/50">{Math.round((selected.progress ?? 0) * 100)}% of route</p>
            {aiX.eta[selected.id] && <p className="mt-2 text-xs text-snow/70" data-ai="eta"><span className="ai-pill mr-1">AI</span>Predicted arrival <b className="text-snow">{lagos(aiX.eta[selected.id]!.at)}</b> WAT (likely {lagos(aiX.eta[selected.id]!.from)}–{lagos(aiX.eta[selected.id]!.to)}, from {aiX.eta[selected.id]!.basis}). Staff only.</p>}
            {moveBy.get(selected.id) && <div className="mt-2 rounded-lg bg-amber/10 p-2 text-xs text-amber ring-1 ring-amber/30" data-ai="movement"><b>Unusual movement (advisory)</b><p className="mt-0.5 text-snow/75">{moveBy.get(selected.id)!.explanation}</p><p className="mt-1 text-snow/45">Not an alert. Call the driver or log an incident if needed.</p></div>}
            <div className="mt-4 flex gap-2">
              <Link href={`/trips/${selected.id}/manifest`} className="btn btn-ghost flex-1 text-xs">Manifest (audited)</Link>
              {snap.incidents.find((i) => i.tripId === selected.id) && <Link href={`/incidents/${snap.incidents.find((i) => i.tripId === selected.id)!.id}`} className="btn btn-alert flex-1 text-xs">Open alert</Link>}
            </div>
            <details className="mt-3"><summary className="cursor-pointer text-xs text-snow/60">Message the driver</summary><div className="mt-2"><MessageCompose tenantId={selected.tenantId} tripId={selected.id} routeId={selected.routeId} drivers={(snap.drivers ?? []).filter((d) => d.tenantId === selected.tenantId)} defaultScope={selected.driverUserId ? "driver" : "route"} /></div></details>
            <details className="mt-3"><summary className="cursor-pointer text-xs text-snow/60">Log an incident</summary><div className="mt-2"><LogIncidentForm tripId={selected.id} compact ai={aiX.flags.triage} /></div></details>
          </div>
        )}
      </section>
    </div>
  );
}
