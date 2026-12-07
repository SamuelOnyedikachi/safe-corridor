"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Banknote, Car, ExternalLink, Landmark, LocateFixed, MapPin, Search, Star, User } from "lucide-react";
import MapView, { type MapData } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";
import { deepLinks, dist, naira } from "@/lib/rides.labels";

type LL = [number, number];
type Place = { label: string; at: LL; kind?: "park" | "traveller" | "place" };
type Driver = { userId: string; first: string; initials: string; plate: string | null; vehicle: string | null; operator: string | null; level: string; rating: number | null; trips: number; etaMin: number; distanceM: number; fareKobo: number };

function PlaceSearch({ near, onPick, placeholder }: { near: LL | null; onPick: (p: Place) => void; placeholder: string }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState<{ name: string; detail: string; lon: number; lat: number }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/rides/places?q=${encodeURIComponent(q)}${near ? `&near=${near[0]},${near[1]}` : ""}`).then((x) => x.json()).catch(() => ({ results: [] }));
      setRes(r.results ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, near]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-snow/40" aria-hidden />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="dark-field py-3 pl-9" />
      {res.length > 0 && (
        <ul className="sc-fade absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl bg-[var(--sc-surface)] shadow-[0_16px_40px_rgba(0,0,0,.3)] ring-1 ring-fg/10">
          {res.map((r) => (
            <li key={`${r.name}${r.lon}`}><button type="button" className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-fg/5" onClick={() => { onPick({ label: r.name, at: [r.lon, r.lat] }); setQ(""); setRes([]); }}>
              <MapPin className="h-4 w-4 shrink-0 text-mint" aria-hidden /><span className="min-w-0 flex-1 truncate">{r.name}</span><span className="truncate text-xs text-snow/45">{r.detail}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One screen: pickup (GPS, changeable), destination (quick pick or search), nearby drivers, one button. */
export function GetRide({ config, quick, from }: { config: MapClientConfig; quick: Place[]; from: Place | null }) {
  const router = useRouter();
  const [pickup, setPickup] = useState<Place | null>(from);
  const [editPickup, setEditPickup] = useState(false);
  const [drop, setDrop] = useState<Place | null>(quick[0] ?? null);
  const [drivers, setDrivers] = useState<Driver[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [pay, setPay] = useState<"cash" | "transfer">("cash");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const gps = useRef(false);

  useEffect(() => {
    if (from || gps.current || !("geolocation" in navigator)) return;
    gps.current = true;
    navigator.geolocation.getCurrentPosition((p) => setPickup((x) => x ?? { label: "My location", at: [Math.round(p.coords.longitude * 1e5) / 1e5, Math.round(p.coords.latitude * 1e5) / 1e5] }), () => setEditPickup(true), { enableHighAccuracy: true, timeout: 15_000 });
  }, [from]);

  useEffect(() => {
    if (!pickup) return;
    let off = false;
    const load = async () => {
      const r = await fetch(`/api/rides/drivers?from=${pickup.at[0]},${pickup.at[1]}${drop ? `&to=${drop.at[0]},${drop.at[1]}` : ""}`, { cache: "no-store" }).then((x) => x.json()).catch(() => ({ drivers: [] }));
      if (!off) { setDrivers(r.drivers ?? []); setSel((s) => (s && r.drivers?.some((d: Driver) => d.userId === s) ? s : r.drivers?.[0]?.userId ?? null)); }
    };
    void load(); const i = setInterval(load, 15_000);
    return () => { off = true; clearInterval(i); };
  }, [pickup, drop]);

  const chosen = drivers?.find((d) => d.userId === sel) ?? null;
  const data: MapData = useMemo(() => ({
    points: [...(pickup ? [{ id: "pickup", lon: pickup.at[0], lat: pickup.at[1], label: pickup.label, kind: "me" as const }] : []), ...(drop ? [{ id: "drop", lon: drop.at[0], lat: drop.at[1], label: drop.label, kind: "park" as const }] : [])],
    lines: pickup && drop ? [{ id: "trip", path: [pickup.at, drop.at], color: "#3DDC97", width: 3, dashed: true, opacity: 0.8 }] : [],
  }), [pickup, drop]);
  const fit: LL[] = [pickup?.at, drop?.at].filter(Boolean) as LL[];

  const request = async () => {
    if (!pickup || !drop) return;
    setBusy(true); setErr(null);
    const r = await fetch("/api/rides", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pickup: pickup.at, pickupLabel: pickup.label, drop: drop.at, dropLabel: drop.label, payment: pay, driverUserId: sel }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok || !j.id) { setErr(j.error ?? "Could not request a ride."); return; }
    router.push(`/ride/${j.id}`);
  };

  return (
    <div className="grid gap-4" data-testid="get-ride">
      <section className="card overflow-hidden">
        <div className="h-52 bg-fg/[0.04]">{fit.length ? <MapView config={config} data={data} center={fit[0]} zoom={13} fitTo={fit} persistView={false} showToggle={false} className="h-full w-full" /> : <div className="grid h-full place-items-center text-sm text-snow/50">Finding you…</div>}</div>
        <div className="grid gap-3 p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-mint/15 text-mint"><LocateFixed className="h-4 w-4" aria-hidden /></span>
            <div className="min-w-0 flex-1">{editPickup ? <PlaceSearch near={pickup?.at ?? null} placeholder="Pickup" onPick={(p) => { setPickup(p); setEditPickup(false); }} /> : <><span className="block text-[11px] uppercase tracking-[.08em] text-snow/45">Pickup</span><b className="block truncate text-sm">{pickup?.label ?? "Finding you…"}</b></>}</div>
            {!editPickup && <button type="button" className="text-xs font-semibold text-mint hover:underline" onClick={() => setEditPickup(true)}>Change</button>}
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-1 grid h-8 w-8 place-items-center rounded-full bg-fg/8 text-snow/70"><MapPin className="h-4 w-4" aria-hidden /></span>
            <div className="grid min-w-0 flex-1 gap-2">
              {drop ? (
                <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><span className="block text-[11px] uppercase tracking-[.08em] text-snow/45">To</span><b className="block truncate text-sm">{drop.label}</b></div><button type="button" className="text-xs font-semibold text-mint hover:underline" onClick={() => setDrop(null)}>Change</button></div>
              ) : (
                <>
                  {quick.length > 0 && <div className="flex flex-wrap gap-2">{quick.map((q) => <button key={q.label} type="button" onClick={() => setDrop(q)} className="inline-flex items-center gap-1.5 rounded-full bg-mint/12 px-3 py-1.5 text-xs font-semibold text-mint ring-1 ring-mint/25 hover:bg-mint/20">{q.kind === "park" ? <Landmark className="h-3.5 w-3.5" aria-hidden /> : <User className="h-3.5 w-3.5" aria-hidden />}{q.label}</button>)}</div>}
                  <PlaceSearch near={pickup?.at ?? null} placeholder="Where to?" onPick={setDrop} />
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {pickup && (
        <section className="grid gap-2" aria-live="polite">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[.1em] text-snow/45">Nearby drivers</h2>
          {drivers == null ? <div className="card h-20 animate-pulse motion-reduce:animate-none" /> : drivers.length === 0 ? (
            <div className="card p-6 text-center text-sm text-snow/55">No Safe Corridor drivers nearby right now.</div>
          ) : (
            <ul className="grid gap-2" role="radiogroup" aria-label="Choose a driver">
              {drivers.map((d) => (
                <li key={d.userId}>
                  <button type="button" role="radio" aria-checked={sel === d.userId} onClick={() => setSel(d.userId)} data-testid="ride-driver"
                    className={`card sc-lift flex w-full items-center gap-3 p-3.5 text-left ring-2 transition ${sel === d.userId ? "ring-mint/60" : "ring-transparent"}`}>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-mint/35 to-mint/10 text-base font-semibold text-mint ring-1 ring-mint/25">{d.initials}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm"><b className="truncate">{d.first}</b>{d.plate && <span className="rounded-md bg-fg/8 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide">{d.plate}</span>}{d.rating != null && <span className="inline-flex items-center gap-0.5 text-xs text-snow/60"><Star className="h-3 w-3 fill-amber text-amber" aria-hidden />{d.rating}</span>}</span>
                      <span className="block truncate text-xs text-snow/50">{[d.vehicle, d.level, d.operator].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="text-right"><b className="block text-sm tabular">{d.etaMin} min</b><span className="block text-xs text-snow/50 tabular">{drop ? naira(d.fareKobo) : dist(d.distanceM)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {pickup && drop && chosen && (
        <section className="grid gap-3">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-fg/[0.05] p-1" role="radiogroup" aria-label="Payment">
            {(["cash", "transfer"] as const).map((p) => <button key={p} type="button" role="radio" aria-checked={pay === p} onClick={() => setPay(p)} className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition ${pay === p ? "bg-[var(--sc-surface)] shadow-sm" : "text-snow/60"}`}>{p === "cash" ? <Banknote className="h-4 w-4" aria-hidden /> : <Car className="h-4 w-4" aria-hidden />}{p === "cash" ? "Cash" : "Transfer"}</button>)}
          </div>
          {err && <p role="alert" className="text-xs text-alert">{err}</p>}
          <button type="button" className="btn btn-mint w-full py-3.5 text-base" disabled={busy} onClick={request} data-testid="ride-request">{busy ? "Requesting…" : `Request ${chosen.first} · ${naira(chosen.fareKobo)}`}</button>
          <p className="text-center text-[11px] text-snow/45">If {chosen.first} doesn't answer in 30 s, we ask the next nearest driver.</p>
        </section>
      )}

      {pickup && drop && (
        <details className="group">
          <summary className="cursor-pointer list-none px-1 text-center text-xs text-snow/50 hover:text-snow">Use another app</summary>
          <div className="mt-2 grid grid-cols-3 gap-2">{deepLinks(pickup.at, drop.at, drop.label).map((l) => <a key={l.id} href={l.url} target="_blank" rel="noreferrer" className="btn btn-soft text-xs">{l.name}<ExternalLink className="h-3 w-3" aria-hidden /></a>)}</div>
        </details>
      )}
    </div>
  );
}
