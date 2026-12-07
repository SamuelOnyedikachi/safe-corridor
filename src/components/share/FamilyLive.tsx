"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Car, CarFront, Footprints, LocateFixed, Siren, WifiOff, X } from "lucide-react";
import MapView, { type MapData } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";
import type { FamilyFrame } from "@/lib/familyStream";

type Conn = "live" | "reconnecting" | "ended";
const t = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso)) : "—");
const ago = (iso: string | null, now: number) => {
  if (!iso) return "no position yet";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 5 ? "just now" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
};

/**
 * The family link's live view: the route line, this vehicle moving on it, a Live / updated-ago indicator, progress and ETA.
 * Streams over SSE (`/api/share/<token>/stream`) and falls back to polling `/live` if the stream drops. This vehicle only.
 */
type Eta = { near: boolean; label?: string; mode?: "walk" | "drive"; distanceM?: number; path?: [number, number][]; target?: "traveller" | "arrival" };
const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);

/**
 * "Show my way to David": watches this phone's position (kept in the browser, sent only to work out the route, never
 * stored) and asks for a route to the traveller, or to the arrival point before the first fix. Refreshes every 20 s.
 */
function useWayTo(token: string, on: boolean, travellerKey: string) {
  const [me, setMe] = useState<[number, number] | null>(null);
  const [eta, setEta] = useState<Eta | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const last = useRef(0);
  useEffect(() => {
    if (!on) { setMe(null); setEta(null); setErr(null); return; }
    if (!("geolocation" in navigator)) { setErr("This browser cannot share location."); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setErr(null); setMe([Math.round(p.coords.longitude * 1e5) / 1e5, Math.round(p.coords.latitude * 1e5) / 1e5]); },
      (e) => setErr(e.code === 1 ? "Location is blocked for this site." : "Could not get your location."),
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  useEffect(() => {
    if (!on || !me) return;
    const run = async () => {
      last.current = Date.now();
      try {
        const r = await fetch(`/api/share/${encodeURIComponent(token)}/route?from=${me[0]},${me[1]}`, { cache: "no-store" });
        if (r.ok) setEta(await r.json());
      } catch { /* keep the last answer */ }
    };
    if (Date.now() - last.current > 10_000) void run();
    const i = setInterval(run, 20_000);
    return () => clearInterval(i);
  }, [on, me, token, travellerKey]);
  return { me, eta, err };
}

export function FamilyLive({ token, config, initial, path }: { token: string; config: MapClientConfig; initial: FamilyFrame; path: [number, number][] }) {
  const [f, setF] = useState(initial);
  const [conn, setConn] = useState<Conn>("live");
  const [now, setNow] = useState(() => Date.now());
  const ended = useRef(false);
  const [way, setWay] = useState(false);
  const w = useWayTo(token, way, `${f.lon},${f.lat}`);
  const routeOn = way && !!w.eta?.near && (w.eta.path?.length ?? 0) > 1;

  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  useEffect(() => {
    let es: EventSource | null = null, poll: ReturnType<typeof setInterval> | undefined, dead = false;
    const apply = (j: FamilyFrame) => { setF(j); setConn("live"); };
    const startPoll = () => {
      if (poll || dead) return;
      poll = setInterval(async () => {
        try {
          const r = await fetch(`/api/share/${encodeURIComponent(token)}/live`, { cache: "no-store" });
          if (r.status === 404) { ended.current = true; setConn("ended"); clearInterval(poll); return; }
          if (r.ok) apply(await r.json());
        } catch { setConn("reconnecting"); }
      }, 8000);
    };
    const open = () => {
      if (typeof EventSource === "undefined") { startPoll(); return; }
      es = new EventSource(`/api/share/${encodeURIComponent(token)}/stream`);
      es.addEventListener("frame", (e) => { try { apply(JSON.parse((e as MessageEvent).data)); if (poll) { clearInterval(poll); poll = undefined; } } catch { /* ignore */ } });
      es.addEventListener("ended", () => { ended.current = true; setConn("ended"); es?.close(); });
      es.onerror = () => { if (ended.current) return; setConn("reconnecting"); if (es?.readyState === EventSource.CLOSED) { startPoll(); setTimeout(() => { if (!dead && !ended.current) { es?.close(); open(); } }, 15_000); } else startPoll(); };
    };
    open();
    return () => { dead = true; es?.close(); clearInterval(poll); };
  }, [token]);

  const arrived = f.status === "arrived";
  const fresh = f.updatedAt ? now - new Date(f.updatedAt).getTime() < 90_000 : false;
  const badge = f.emergency ? { text: "Emergency", cls: "bg-alert/25 text-[#FF8A8E]", dot: "bg-alert pulse" }
    : arrived ? { text: "Arrived", cls: "bg-mint/20 text-mint", dot: "bg-mint" }
    : conn === "reconnecting" ? { text: "Reconnecting", cls: "bg-amber/25 text-amber", dot: "bg-amber pulse" }
    : conn === "ended" ? { text: "Link ended", cls: "bg-white/10 text-white/70", dot: "bg-white/50" }
    : fresh ? { text: "Live", cls: "bg-mint/15 text-mint", dot: "bg-mint pulse" }
    : { text: "Waiting for signal", cls: "bg-white/10 text-white/80", dot: "bg-white/50" };

  const data: MapData = {
    vehicles: f.lat != null && f.lon != null ? [{
      id: "this", label: f.private ? f.first : (f.plate || f.first), lon: f.lon, lat: f.lat, heading: f.heading, state: f.emergency ? "alert" : "ok", kind: f.private ? "car" : "bus",
      hover: { plate: f.plate ?? undefined, private: f.private, status: f.status, speedKph: f.speedKph, lastFixAt: f.updatedAt },
    }] : [],
    routes: path.length > 1 ? [{ id: "route", path }] : [],
    lines: routeOn ? [{ id: "way", path: w.eta!.path!, color: "#3DDC97", width: 4, dashed: w.eta!.mode === "walk", opacity: 0.95, title: w.eta!.label }] : [],
    points: way && w.me ? [{ id: "me", lon: w.me[0], lat: w.me[1], label: "You", kind: "me" }] : [],
  };
  const fit: [number, number][] = routeOn ? w.eta!.path! : path.length > 1 ? path : f.lat != null && f.lon != null ? [[f.lon, f.lat]] : [];

  return (
    <div data-testid="family-live" data-conn={conn}>
      {f.lat == null || f.lon == null ? (
        <div className="grid h-56 place-items-center bg-fg/[0.04] text-sm text-snow/55">Waiting for a live position.</div>
      ) : (
        <div className="relative h-60 overflow-hidden" data-testid="family-map">
          <MapView config={config} data={data} center={[f.lon, f.lat]} zoom={11} fitTo={fit} persistView={false} showToggle={false} className="h-full w-full" />
          {routeOn && <WayChip eta={w.eta!} />}
          {conn === "reconnecting" && <p className="pointer-events-none absolute inset-x-3 top-3 flex items-center gap-2 rounded-xl bg-night/85 px-3 py-2 text-xs text-snow shadow-lg"><WifiOff className="h-3.5 w-3.5" aria-hidden />Connection lost. Showing the last known position; retrying.</p>}
        </div>
      )}
      {f.status !== "cancelled" && conn !== "ended" && (
        <WayBar first={f.first} on={way} eta={w.eta} err={w.err} waiting={way && !w.eta && !w.err} onToggle={() => setWay((x) => !x)} />
      )}
      {f.status !== "cancelled" && conn !== "ended" && w.eta?.near && w.eta.mode === "drive" && (f.lon != null && f.lat != null) && (
        <a href={`/ride?to=${f.lon},${f.lat}&toLabel=${encodeURIComponent(f.first)}&kind=traveller`} className="sc-fade flex items-center gap-3 border-b border-fg/[0.06] px-4 py-3 hover:bg-fg/[0.03]" data-testid="ride-to">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-mint/15 text-mint"><CarFront className="h-4 w-4" aria-hidden /></span>
          <b className="flex-1 text-sm">Ride to {f.first}</b><ArrowRight className="h-4 w-4 text-snow/40" aria-hidden />
        </a>
      )}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-6 text-[#F4F6F8]">
        <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-mint/15 blur-3xl" aria-hidden />
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-[.1em] text-white/55">{f.first}’s journey</p>
          <span className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${badge.cls}`} data-testid="live-badge" role="status"><span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />{badge.text}</span>
        </div>
        {(f.origin || f.destination) && <p className="mt-3 flex items-center gap-2 text-sm text-white/70"><span className="truncate">{f.origin}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-mint" aria-hidden /><span className="truncate">{f.destination}</span></p>}
        <h1 className="mt-2 text-[26px] font-semibold leading-tight">{arrived ? `Arrived in ${f.destination ?? "your destination"}` : f.near ? `Near ${f.near}` : "On the way"}</h1>
        {!arrived && (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={f.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Journey progress"><div className="h-full rounded-full bg-mint shadow-[0_0_12px_rgba(61,220,151,.6)] transition-[width] duration-700" style={{ width: `${f.progress}%` }} /></div>
            <p className="mt-1.5 flex justify-between text-[11px] text-white/50 tabular"><span>{f.speedKph != null && f.speedKph > 1 && fresh ? `${Math.round(f.speedKph)} km/h` : ""}</span><span>{f.progress}% of the way</span></p>
          </div>
        )}
        {f.emergency && <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-alert/25 p-3 text-sm ring-1 ring-alert/40"><Siren className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Emergency in progress. Responders have been sent.</p>}
      </div>
      <div className="grid grid-cols-2 divide-x divide-fg/[0.06]">
        <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">{arrived ? "Arrived" : "Expected"}</p><p className="mt-1 font-semibold tabular">{arrived ? `${t(f.updatedAt)} WAT` : `${t(f.etaFrom)}–${t(f.etaTo)} WAT`}</p></div>
        <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Last update</p><p className="mt-1 font-semibold tabular" data-testid="updated-ago">{ago(f.updatedAt, now)}</p></div>
      </div>
    </div>
  );
}

function WayChip({ eta }: { eta: Eta }) {
  const Icon = eta.mode === "walk" ? Footprints : Car;
  return (
    <p className="sc-fade pointer-events-none absolute left-3 top-3 inline-flex items-center gap-2 rounded-full bg-night/85 px-3 py-1.5 text-sm font-semibold text-[#F4F6F8] shadow-[0_8px_24px_rgba(0,0,0,.35)] ring-1 ring-white/10 backdrop-blur" data-testid="way-chip" aria-live="polite">
      <Icon className="h-4 w-4 text-mint" aria-hidden />{eta.label}
    </p>
  );
}

function WayBar({ first, on, eta, err, waiting, onToggle }: { first: string; on: boolean; eta: Eta | null; err: string | null; waiting: boolean; onToggle: () => void }) {
  if (!on) {
    return (
      <button type="button" onClick={onToggle} className="sc-lift flex w-full items-center gap-3 border-b border-fg/[0.06] px-4 py-3 text-left" data-testid="way-start">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-mint/15 text-mint"><LocateFixed className="h-4 w-4" aria-hidden /></span>
        <span className="min-w-0 flex-1"><b className="block text-sm">Show my way to {first}</b><span className="block text-xs text-snow/50">Uses your location on this phone. Not saved.</span></span>
      </button>
    );
  }
  const text = err ?? (waiting ? "Finding you…" : eta && !eta.near ? `You are not near ${first} yet.` : eta?.label ?? "Finding you…");
  const sub = !err && eta?.near && eta.distanceM != null ? `${eta.mode === "walk" ? "Walking" : "Driving"} · ${fmtDist(eta.distanceM)}${eta.target === "arrival" ? " to the arrival point" : ""}` : null;
  return (
    <div className="flex items-center gap-3 border-b border-fg/[0.06] px-4 py-3" aria-live="polite" data-testid="way-bar">
      <span className={`grid h-9 w-9 place-items-center rounded-full ${err ? "bg-amber/15 text-amber" : "bg-mint/15 text-mint"}`}>{eta?.mode === "walk" ? <Footprints className="h-4 w-4" aria-hidden /> : <Car className="h-4 w-4" aria-hidden />}</span>
      <span className="min-w-0 flex-1"><b className="block text-sm tabular">{text}</b>{sub && <span className="block text-xs text-snow/50">{sub}</span>}</span>
      <button type="button" onClick={onToggle} aria-label="Stop sharing my location" className="grid h-8 w-8 place-items-center rounded-full text-snow/60 ring-1 ring-fg/10 hover:bg-fg/10"><X className="h-4 w-4" aria-hidden /></button>
    </div>
  );
}
