"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import type { Map as MlMap } from "maplibre-gl";
import MapView, { type LngLat, type MapVehicle } from "@/components/MapView";
import MapToolkit from "@/components/map/MapToolkit";
import { hostVehicleId } from "@/lib/map/highlight";
import type { MapClientConfig } from "@/lib/map/config";
import type { LiveSnapshot } from "@/lib/live";
import { ackIncident } from "@/app/incidents/actions";
import { LogIncidentForm } from "@/components/ops/LogIncidentForm";
import { MessageCompose } from "@/components/ops/MessageCompose";
import { useLive } from "@/lib/client/useLive";
import { Dock, SearchBox, useWidgetState, WIDGETS, Widgets, type Filters, type SearchPick } from "@/components/live/Panels";
import type { Feed, FeedVehicle } from "@/lib/liveMap";
import { MapChrome } from "@/components/map/MapChrome";
import { useMapPrefs, setMapStyle, setMarkers } from "@/lib/client/mapStyle";
import { KINDS } from "@/components/live/icons";
import { NavIcon } from "@/components/nav/Icon";
import { Pagination } from "@/components/ui/Pagination";
import { useClientPaging } from "@/lib/client/pageSize";
import { pageSlice } from "@/lib/paging";
import { ControlDrill, CARD_META, type CardKey } from "./ControlDrill";
import { MapLegend, TRIP_STATUS_ITEMS, ALARM_ITEMS, tripLegendStatus } from "@/components/map/MapLegend";
import { ChevronLeft, ChevronRight } from "lucide-react";
import ReplayBar from "@/components/replay/ReplayBar";
import ReplayLayer from "@/components/replay/ReplayLayer";
import { replay, replayFromUrl, useReplayField } from "@/lib/client/replayStore";

/** Live layers switched off while replaying: vehicles, incident and warning points, advisories and risk zones (parks and routes stay). */
const HIDE_LIVE = (id: string) => /^sc-(vehicles|vehicle-labels|veh-hover|points|pt-icons|pt-amb|point-labels|shape-|corridor-|lines|gf-|adv-|route-band)/.test(id);

const CONTROL_STATES: Record<string, string> = { ok: "Normal", warn: "Warning", alert: "Alarm", stale: "No signal" };
const CONTROL_WIDGETS = [...WIDGETS, { id: "legend", title: "Map legend", icon: "layers" }, { id: "kpis", title: "Network stats", icon: "stats" }] as const;

type Trip = LiveSnapshot["trips"][number];
type Inc = LiveSnapshot["incidents"][number];

/** Build a live-map Feed from the control-room snapshot so search and widgets can reuse the same components. */
function feedFromSnap(snap: LiveSnapshot): Feed {
  const routes: Feed["routes"] = {};
  const pairs = new Map<string, { name: string; count: number; routeIds: string[] }>();
  const vehicles: FeedVehicle[] = snap.trips.map((t) => {
    const status = tripLegendStatus(t);
    if (!routes[t.routeId]) routes[t.routeId] = { id: t.routeId, origin: t.origin, destination: t.destination, path: (t.path ?? []) as LngLat[] };
    if (status === "on_route" || status === "delayed") {
      const name = [t.origin, t.destination].sort().join(" ⇄ ");
      const b = pairs.get(name) ?? { name, count: 0, routeIds: [] };
      b.count += 1;
      if (!b.routeIds.includes(t.routeId)) b.routeIds.push(t.routeId);
      pairs.set(name, b);
    }
    return {
      id: t.id, mode: "live" as const, routeId: t.routeId, kind: t.vehicleKind ?? "bus", model: null,
      plate: t.plate, code: t.private ? null : t.code, operator: t.operator, origin: t.origin, destination: t.destination,
      status, progress: t.progress ?? 0, rate: 0, ageSec: 0, near: t.near, nearState: "",
      state: (t.state as FeedVehicle["state"]) ?? "ok", etaFrom: null, etaTo: null, departedAt: t.departedAt,
      speedKph: t.speed, off: null, asOf: snap.at, estimated: false, private: !!t.private,
    };
  });
  const ops = new Set(vehicles.filter((v) => !v.private).map((v) => v.operator));
  return {
    at: snap.at,
    viewer: { mode: "live", delayMin: 0, staff: true, superAdmin: false, name: null },
    vehicles, routes,
    parks: (snap.parks ?? []).map((pk) => ({ id: pk.id, name: pk.name, lon: pk.lon, lat: pk.lat })),
    advisories: (snap.advisories ?? []).map((a) => {
      const pts = shapePoints(a.shapes);
      return {
        id: a.id, name: a.title, kind: a.kind, kindLabel: a.kind, color: a.color,
        severity: a.severity as "low" | "medium" | "high", area: a.area ?? "", hours: null, until: a.expiresAt,
        center: (pts[0] ?? [7.5, 9]) as LngLat, polygon: null, shapes: (a.shapes as GeoJSON.FeatureCollection | null) ?? null, notes: null,
      };
    }),
    busiest: [...pairs.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    stats: {
      onRoad: snap.trips.filter((t) => t.status === "departed").length,
      tripsToday: snap.trips.length,
      arrivedToday: 0,
      operators: ops.size,
      boarding: snap.trips.filter((t) => t.status === "boarding").length,
    },
    demo: false,
  };
}

const SIDEBAR_KEY = "sc.control.sidebar";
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
  const [sel, setSel] = useState<string | null>(null);
  const [fit, setFit] = useState<LngLat[] | null>(null);
  const [pending, start] = useTransition();
  const [map, setMap] = useState<MlMap | null>(null);
  const [card, setCard] = useState<CardKey | null>(null);
  const lp = useClientPaging(tab);
  const lpWin = { page: lp.page, size: lp.size, offset: 0 };
  const prefs = useMapPrefs();
  const widgets = useWidgetState("sc.widgets.control.v1");
  const [filters, setFilters] = useState<Filters>({ kinds: [], statuses: [], operator: "", routes: true, advisories: true });
  const [legendTab, setLegendTab] = useState<"trip" | "alarms">("trip");
  const [legendHidden, setLegendHidden] = useState<string[]>([]);
  const toggleLegend = (key: string) => setLegendHidden((h) => (h.includes(key) ? h.filter((k) => k !== key) : [...h, key]));
  // Map replay (time travel): the bar takes the dock's place; Query area and Ask AI follow the replay time.
  const replaying = useReplayField("active");
  useEffect(() => { replayFromUrl(); return () => replay.exit({ keepUrl: true }); }, []);
  useEffect(() => { if (replaying) { setSel(null); setCard(null); } }, [replaying]);
  // Sidebar collapse (chevron), remembered in this browser; the map is resized after the width change.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1"); } catch { /* storage off */ } }, []);
  const toggleSidebar = () => setCollapsed((c) => { const n = !c; try { localStorage.setItem(SIDEBAR_KEY, n ? "1" : "0"); } catch { /* storage off */ } return n; });
  useEffect(() => {
    if (!map) return;
    let n = 0; const id = requestAnimationFrame(function tick() { map.resize(); if (++n < 3) requestAnimationFrame(tick); });
    return () => cancelAnimationFrame(id);
  }, [collapsed, map]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setSel(null); setCard(null); } };
    addEventListener("keydown", key);
    return () => { clearInterval(t); removeEventListener("keydown", key); };
  }, []);

  const trips = useMemo(() => {
    const rank = { alert: 0, warn: 1, stale: 2, ok: 3 } as Record<string, number>;
    return [...snap.trips].sort((a, b) => rank[a.state] - rank[b.state] || (a.status === "departed" ? -1 : 1));
  }, [snap.trips]);
  const feed = useMemo(() => feedFromSnap(snap), [snap]);
  const selected = snap.trips.find((t) => t.id === sel) ?? null;
  const aiX = snap.ai ?? { flags: { triage: false, nlSearch: false }, movement: [], eta: {}, reports: 0 };
  const moveBy = new Map(aiX.movement.map((m) => [m.tripId, m]));
  const shownTrip = (t: Trip) => (!filters.kinds.length || filters.kinds.includes(t.vehicleKind ?? "bus")) && (!filters.statuses.length || filters.statuses.includes(t.state)) && (!filters.operator || t.operator === filters.operator) && !legendHidden.includes(tripLegendStatus(t)) && !legendHidden.includes(t.state);
  const vehicles: MapVehicle[] = snap.trips.filter((t) => t.lat != null && t.lon != null && (shownTrip(t) || t.id === sel)).map((t) => ({ id: t.id, label: t.private ? "Private trip" : `${t.code} · ${t.plate}`, lat: t.lat!, lon: t.lon!, heading: t.heading, state: t.state as MapVehicle["state"], kind: t.private ? "car" : (t.vehicleKind ?? "bus"), hover: { plate: t.plate, code: t.private ? undefined : t.code, operator: t.operator, route: `${t.origin} → ${t.destination}`, origin: t.origin, destination: t.destination, status: t.status, speedKph: t.speed, lastFixAt: t.lastFixAt, private: !!t.private } }));
  const operators = [...new Set(snap.trips.map((t) => t.operator))].sort();
  const openCount = snap.incidents.filter((i) => i.status === "open").length;
  const staleTrips = snap.trips.filter((t) => t.status === "departed" && (!t.lastFixAt || now - new Date(t.lastFixAt).getTime() > 10 * 60_000));
  const openInc = snap.incidents.filter((i) => i.status === "open");
  const advisories = snap.advisories ?? [];
  const cardItems = {
    road: snap.trips.filter((t) => t.status === "departed"), boarding: snap.trips.filter((t) => t.status === "boarding"), stale: staleTrips,
  };
  const stats: [CardKey, number, string][] = [
    ["road", cardItems.road.length, "text-snow"],
    ["boarding", cardItems.boarding.length, "text-snow"],
    ["alerts", openCount, openCount ? "text-alert" : "text-snow"],
    ["stale", staleTrips.length, "text-amber"],
    ["advisories", advisories.length, advisories.length ? "text-amber" : "text-snow"],
  ];

  const hasLeftWidgets = widgets.ready && WIDGETS.some((w) => !widgets.closed.includes(w.id));
  const pick = (t: Trip) => { setSel(t.id); if (t.lat != null && t.lon != null) setFit([[t.lon, t.lat]]); else setFit(t.path as LngLat[]); };
  const pickInc = (i: Inc) => { if (i.tripId) setSel(i.tripId); if (i.lat != null && i.lon != null) setFit([[i.lon, i.lat]]); };
  const onSearchPick = (p: SearchPick) => {
    if (p.type === "vehicle") { const t = snap.trips.find((x) => x.id === p.id); if (t) { pick(t); setTab("trips"); } return; }
    if (p.type === "code") {
      const raw = p.id.toUpperCase().replace(/\s/g, "");
      const code = raw.startsWith("SC") ? raw.replace(/^SC-?/, "SC-") : "SC-" + raw;
      const t = snap.trips.find((x) => x.code?.toUpperCase() === code || x.code?.toUpperCase() === raw);
      if (t) { pick(t); setTab("trips"); }
      return;
    }
    if (p.type === "place" && p.at) { setFit([p.at]); return; }
    if (p.type === "route" && p.routeIds?.length) {
      const pts = p.routeIds.flatMap((id) => feed.routes[id]?.path ?? []);
      if (pts.length) setFit(pts);
      return;
    }
    if (p.type === "operator") {
      const pts = snap.trips.filter((t) => t.operator === p.id && t.lon != null && t.lat != null).map((t) => [t.lon!, t.lat!] as LngLat);
      if (pts.length) setFit(pts);
      setTab("trips");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      {collapsed && (
        <aside id="live-trips" data-k="Live trips and alarms" data-collapsed="1" data-testid="control-sidebar" className="flex w-full shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-2 text-snow md:w-11 md:flex-col md:items-center md:border-b-0 md:border-r md:px-0 md:py-3">
          <button onClick={toggleSidebar} className="grid h-8 w-8 place-items-center rounded-lg text-snow/70 ring-1 ring-line hover:bg-slate2 hover:text-snow" title="Show the trips and alerts list" aria-label="Expand sidebar" aria-expanded={false} data-testid="sidebar-toggle"><ChevronRight className="h-4 w-4" /></button>
          <span className={`h-2 w-2 rounded-full ${conn === "live" ? "bg-safe" : "bg-amber"}`} title={conn === "live" ? `Live · ${transport === "ws" ? "WebSocket" : "SSE"}` : "Reconnecting"} />
          {snap.incidents.length > 0 && <button onClick={() => { setTab("alerts"); toggleSidebar(); }} className="rounded-full bg-alert px-1.5 text-xs font-semibold" title={`${snap.incidents.length} active alerts`}>{snap.incidents.length}</button>}
          <span className="text-xs text-snow/50 md:mt-1" title={`${snap.trips.length} trips`}>{snap.trips.length}</span>
          <span className="text-xs font-semibold uppercase tracking-wider text-snow/50 md:hidden">{roomLabel}</span>
        </aside>
      )}
      <aside id={collapsed ? undefined : "live-trips"} hidden={collapsed} data-k="Live trips and alarms" data-testid={collapsed ? undefined : "control-sidebar"} className={`${collapsed ? "!hidden" : "flex"} max-h-[42vh] w-full shrink-0 flex-col border-b border-line bg-panel text-snow md:max-h-none md:w-[360px] md:border-b-0 md:border-r`}>
        <div className="border-b border-line p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate font-semibold uppercase tracking-wider text-snow/50">{roomLabel}</span>
            <span className="flex shrink-0 items-center gap-2">
              <span className={`flex items-center gap-1.5 ${conn === "live" ? "text-safe" : "text-amber"}`}><span className={`h-1.5 w-1.5 rounded-full ${conn === "live" ? "bg-safe" : "bg-amber"}`} />{conn === "live" ? `Live · ${transport === "ws" ? "WebSocket" : "SSE"}` : "Reconnecting"}</span>
              <button onClick={toggleSidebar} className="grid h-6 w-6 place-items-center rounded-md text-snow/60 ring-1 ring-line hover:bg-slate2 hover:text-snow" title="Hide the list (more map)" aria-label="Collapse sidebar" aria-expanded data-testid="sidebar-toggle"><ChevronLeft className="h-3.5 w-3.5" /></button>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-night p-1 text-sm font-semibold">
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
          {(snap.zoneActivity ?? []).length > 0 && (
            <details className="mt-2 rounded-lg bg-night px-2 py-1.5 text-xs ring-1 ring-line" data-testid="zone-activity">
              <summary className="cursor-pointer text-snow/70"><NavIcon name="Hexagon" className="mr-1 inline h-3.5 w-3.5 text-violet" />Zone activity <span className="text-snow/45">({snap.zoneActivity.length}, last 6 h)</span></summary>
              <ul className="mt-1.5 space-y-1">
                {snap.zoneActivity.map((z) => (
                  <li key={z.id} className="flex items-baseline gap-2">
                    <span className="tabular text-snow/45">{lagos(z.at)}</span>
                    <span className="min-w-0 flex-1 truncate">
                      <b className="tabular">{z.plate}</b> {z.event === "enter" ? "entered" : z.event === "exit" ? "left" : z.event === "dwell" ? "stayed in" : "left park"}{" "}
                      {z.geofenceId ? <Link href={`/admin/geofences/${z.geofenceId}`} className="hover:underline">{z.zone}</Link> : z.zone}
                    </span>
                    {z.incidentId ? <Link href={`/incidents/${z.incidentId}`} className="text-alert hover:underline">alarm</Link>
                      : z.tripId ? <button onClick={() => { setSel(z.tripId!); setTab("trips"); }} className={z.outcome === "not_released" ? "text-alert" : z.outcome === "warned" ? "text-amber" : "text-snow/55"}>{z.outcome === "notified" ? "notified" : z.outcome === "warned" ? (z.private ? "traveller warned" : "driver warned") : z.outcome === "acknowledged" ? "acknowledged" : z.outcome === "departed" ? "auto-departed" : z.outcome === "not_released" ? "not released" : z.outcome}</button> : null}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "alerts" ? (
            snap.incidents.length === 0 ? <p className="p-6 text-center text-sm text-snow/50">No active alerts.</p> :
            pageSlice(snap.incidents, lpWin).map((i) => (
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
          ) : pageSlice(trips, lpWin).map((t) => (
            <button key={t.id} onClick={() => pick(t)} className={`block w-full border-b border-line p-3 text-left hover:bg-slate2/40 ${sel === t.id ? "bg-slate2/60" : ""}`}>
              <div className="flex items-center gap-2 text-sm"><span className={`h-2 w-2 rounded-full ${STATE_DOT[t.state]}`} /><b className="tabular">{t.code}</b><span className="text-snow/50">{t.plate}</span>{t.private && <span className="pill bg-sky/15 text-sky" data-testid="private-pill">Private</span>}{t.warned && <span className="pill bg-[#FF9F43]/20 text-[#FF9F43]">warned</span>}<span className="ml-auto text-xs capitalize text-snow/50">{t.status}</span></div>
              <p className="mt-1 text-xs text-snow/70">{t.origin} → {t.destination} · {t.operator}</p>
              {moveBy.get(t.id) && <p className="mt-1 text-xs text-amber" data-ai="movement-tag"><span className="ai-pill mr-1">AI</span>Unusual movement: {moveBy.get(t.id)!.kind === "stop" ? "unexpected stop" : moveBy.get(t.id)!.kind === "slow" ? "much slower than usual" : "much faster than usual"}</p>}
              <div className="mt-2 flex items-center gap-2 text-xs text-snow/50">
                <div className="h-1 flex-1 overflow-hidden rounded bg-night"><div className="h-full bg-safe" style={{ width: `${Math.round((t.progress ?? 0) * 100)}%` }} /></div>
                <span>near {t.near}</span><span>· {ago(t.lastFixAt, now)}</span>
              </div>
            </button>
          ))}
          <div className="px-3 pb-3"><Pagination total={tab === "alerts" ? snap.incidents.length : trips.length} page={lp.page} size={lp.size} onPage={lp.setPage} onSize={lp.setSize} className="!border-line" /></div>
        </div>
      </aside>
      <section id="control-map" data-k="Control room map" className="sc-live relative min-h-[58vh] min-w-0 flex-1 md:min-h-0">
        <MapView noteTop={64} showNav={false} config={config} data={{
          vehicles, corridors: (filters.advisories ? snap.corridors : []) as never,
          routes: filters.routes ? snap.trips.filter((t) => shownTrip(t) || t.id === sel).map((t) => ({ id: t.id, path: t.path as LngLat[], highlight: t.id === sel, title: `${t.origin} → ${t.destination}` })) : snap.trips.filter((t) => t.id === sel).map((t) => ({ id: t.id, path: t.path as LngLat[], highlight: true, title: `${t.origin} → ${t.destination}` })),
          points: [
            ...(snap.parks ?? []).map((pk) => ({ id: pk.id, lat: pk.lat, lon: pk.lon, label: pk.name, kind: "park" as const })),
            ...snap.incidents.filter((i) => i.lat != null && i.lon != null && !legendHidden.includes("incident")).map((i) => ({ id: i.id, lat: i.lat!, lon: i.lon!, label: i.label, kind: "incident" as const, severity: i.severity, at: i.createdAt, plate: i.plate, operator: i.operator })),
            ...(snap.nearby ?? []).filter((n) => n.lat != null && n.lon != null).map((n) => ({ id: `n-${n.id}`, lat: n.lat!, lon: n.lon!, label: `${n.plate} warned`, kind: "nearby" as const })),
          ],
          shapes: { type: "FeatureCollection", features: (filters.advisories ? snap.advisories ?? [] : []).flatMap((a) => ((a.shapes as unknown as GeoJSON.FeatureCollection)?.features ?? []).map((f) => ({ ...f, properties: { ...f.properties, color: a.color, id: a.id, title: a.title, kind: a.kind, severity: a.severity, area: a.area, until: a.expiresAt } }))) },
        }} onVehicleClick={(id) => { setSel(id); setTab("trips"); }} fitTo={fit} onReady={setMap} />
        {replaying && map && <ReplayLayer map={map} hide={HIDE_LIVE} dark={prefs.style !== "light"} />}
        {replaying && <div className="pointer-events-none absolute inset-0 z-[5] ring-2 ring-inset ring-amber/30" aria-hidden />}
        <MapToolkit map={map} storageKey="sc-tk-control" initialOpen={false} smart bottom={replaying ? 150 : 104}
          onItem={(it) => {
            const id = hostVehicleId(it);
            if (!id) { setSel(null); return; }
            if (snap.trips.some((t) => t.id === id)) { setSel(id); setTab("trips"); return true; }
          }} />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center p-3">
          <div className="pointer-events-auto w-full max-w-xl"><SearchBox feed={feed} onPick={onSearchPick} /></div>
        </div>
        {!replaying && <Widgets feed={feed} state={widgets} onRoute={(ids) => { const pts = ids.flatMap((id) => feed.routes[id]?.path ?? []); if (pts.length) setFit(pts); }} onPlace={(at) => setFit([at])} onVehicle={(id) => { const t = snap.trips.find((x) => x.id === id); if (t) { pick(t); setTab("trips"); } }} />}
        {!replaying && widgets.ready && !widgets.closed.includes("kpis") && <div data-sc-avoid="stats" className={`sc-fade pointer-events-none absolute top-[70px] z-10 hidden gap-2 lg:flex ${hasLeftWidgets ? "left-[328px] right-3" : "left-1/2 -translate-x-1/2"}`}>
          {stats.map(([k, n, c]) => (
            <button key={k} type="button" data-testid={`cr-card-${k}`} aria-pressed={card === k} onClick={() => setCard(card === k ? null : k)}
              className={`pointer-events-auto flex items-center gap-2.5 rounded-lg bg-night/90 px-3 py-2 text-left ring-1 backdrop-blur transition-colors hover:ring-mint/50 ${card === k ? "ring-mint/60" : "ring-line"}`}>
              <NavIcon name={CARD_META[k].icon} size="sm" active={card === k} />
              <span><span className={`block text-lg font-semibold leading-none tabular ${c}`}>{n}</span><span className="mt-1 block text-[11px] text-snow/50">{CARD_META[k].label}</span></span>
            </button>
          ))}
        </div>}
        {card && widgets.ready && !widgets.closed.includes("kpis") && (
          <ControlDrill card={card} onClose={() => setCard(null)} now={now} incidents={card === "alerts" ? openInc : []} advisories={card === "advisories" ? advisories : []}
            trips={card === "road" || card === "boarding" || card === "stale" ? cardItems[card] : []}
            onShowTrip={(t) => { pick(t); setTab("trips"); }} onShowIncident={(i) => { pickInc(i); setTab("alerts"); }}
            onShowAdvisory={(a) => { const pts = shapePoints(a.shapes); if (pts.length) setFit(pts); }} />
        )}
        {widgets.ready && !widgets.closed.includes("legend") && (
          <MapLegend testId="control-legend" onClose={() => widgets.close("legend")}
            groups={[{ id: "trip", label: "Trip status", items: TRIP_STATUS_ITEMS }, { id: "alarms", label: "Alarms", items: ALARM_ITEMS }]}
            group={legendTab} onGroup={(id) => setLegendTab(id as "trip" | "alarms")}
            hidden={legendHidden} onToggle={toggleLegend} />
        )}
        <MapChrome map={map} shifted={!!selected} offline={conn !== "live"} dock={
          replaying ? <ReplayBar /> : <Dock style={prefs.style} setStyle={setMapStyle} filters={filters} setFilters={setFilters} operators={operators} widgets={widgets} markers={prefs.markers} setMarkers={setMarkers}
            kinds={KINDS} statuses={CONTROL_STATES} widgetList={CONTROL_WIDGETS} onReplay={() => replay.enter()} />
        } />
        {selected && !replaying && (
          <div className="absolute right-3 top-[70px] z-10 w-[320px] rounded-xl bg-night/95 p-4 text-snow shadow-2xl ring-1 ring-line">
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
            {aiX.eta[selected.id] && <p className="mt-2 text-xs text-snow/70" data-ai="eta"><span className="ai-pill mr-1">AI</span>Predicted arrival <b className="text-snow">{lagos(aiX.eta[selected.id]!.at)}</b> WAT (likely {lagos(aiX.eta[selected.id]!.from)}–{lagos(aiX.eta[selected.id]!.to)}, from {aiX.eta[selected.id]!.basis}). </p>}
            {moveBy.get(selected.id) && <div className="mt-2 rounded-lg bg-amber/10 p-2 text-xs text-amber ring-1 ring-amber/30" data-ai="movement"><b>Unusual movement (advisory)</b><p className="mt-0.5 text-snow/75">{moveBy.get(selected.id)!.explanation}</p></div>}
            <div className="mt-4 flex gap-2">
              <Link href={`/trips/${selected.id}`} className="btn btn-ghost flex-1 text-xs">Trip</Link>
              {!selected.private && <Link href={`/trips/${selected.id}/manifest`} className="btn btn-ghost flex-1 text-xs">Manifest (audited)</Link>}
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

/** Every [lon, lat] in a GeoJSON collection (used to zoom the map to an advisory). */
function shapePoints(shapes: unknown): LngLat[] {
  const out: LngLat[] = [];
  const walk = (c: unknown) => { if (Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number") out.push([c[0], c[1]]); else if (Array.isArray(c)) c.forEach(walk); };
  for (const f of ((shapes as GeoJSON.FeatureCollection | null)?.features ?? [])) walk((f.geometry as { coordinates?: unknown } | null)?.coordinates);
  return out;
}
