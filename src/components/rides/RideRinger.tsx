"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { nativeApp, nativeSync } from "@/components/global/native";
import { BellRing, Check, MapPin, Navigation, Phone, X } from "lucide-react";
import { enablePush, startRing, stopRing, unlockRing } from "./ring";
import { dist, naira } from "@/lib/rides.labels";

type Offer = { id: string; rider: string; pickup: string; drop: string; distanceM: number; fareKobo: number | null; payment: string; expiresAt: string; toPickupM: number | null };
type Ride = { id: string; status: string; rider: string; riderPhone: string | null; pickup: string; pickupAt: [number, number]; drop: string; dropAt: [number, number]; fareKobo: number | null; payment: string };
const nav = (p: [number, number]) => `https://www.google.com/maps/dir/?api=1&destination=${p[1]},${p[0]}&travelmode=driving`;

/**
 * Driver side of Get a ride: the "Available for rides" switch (which also unlocks sound and asks for push), a full-screen
 * ringing card with a 30 s countdown for each request, and the current ride with navigation and step buttons.
 */
export function RideRinger({ initialOn }: { initialOn: boolean }) {
  const [on, setOn] = useState(initialOn);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [ride, setRide] = useState<Ride | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(30);
  const pos = useRef<GeolocationPosition | null>(null);

  const poll = useCallback(async () => {
    try {
      const r = await fetch("/api/rides/driver/offer", { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json() as { available: boolean; offer: Offer | null; ride: Ride | null };
      setOffer(j.offer); setRide(j.ride);
    } catch { /* offline: try next tick */ }
  }, []);

  useEffect(() => {
    if (!on && !ride) return;
    void poll();
    const i = setInterval(poll, 3000);
    let watch: number | null = null;
    if ("geolocation" in navigator) watch = navigator.geolocation.watchPosition((p) => { pos.current = p; }, () => {}, { enableHighAccuracy: true, maximumAge: 10_000 });
    const ping = setInterval(() => {
      const p = pos.current; if (!p || !on) return;
      fetch("/api/rides/driver/ping", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lat: p.coords.latitude, lon: p.coords.longitude, heading: p.coords.heading != null && !Number.isNaN(p.coords.heading) ? p.coords.heading : null }) }).catch(() => {});
    }, 15_000);
    return () => { clearInterval(i); clearInterval(ping); if (watch != null) navigator.geolocation.clearWatch(watch); };
  }, [on, ride, poll]);

  useEffect(() => {
    if (!offer) { stopRing(); return; }
    startRing();
    const tick = () => setLeft(Math.max(0, Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000)));
    tick(); const i = setInterval(tick, 250);
    return () => { clearInterval(i); stopRing(); };
  }, [offer]);

  const toggle = async () => {
    const next = !on;
    if (next) unlockRing();
    setBusy(true); setErr(null);
    const here = pos.current ?? await new Promise<GeolocationPosition | null>((res) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 10_000 }) : res(null));
    const r = await fetch("/api/rides/driver/available", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: next, ...(here ? { lat: here.coords.latitude, lon: here.coords.longitude } : {}) }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(j.error ?? "Could not switch."); return; }
    setOn(next);
    nativeSync(); // in the app, the background service rings like a call even when locked
    if (next && !nativeApp()) void enablePush();
  };
  const act = async (url: string, body?: object) => {
    setBusy(true); setErr(null);
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) setErr(j.error ?? "Try again.");
    stopRing(); setOffer(null); void poll();
  };

  return (
    <>
      <section className="card overflow-hidden" data-testid="ride-ringer">
        <div className="flex items-center gap-3 p-4">
          <span className={`grid h-10 w-10 place-items-center rounded-2xl ${on ? "bg-mint/15 text-mint" : "bg-fg/8 text-snow/55"}`}><BellRing className="h-5 w-5" aria-hidden /></span>
          <span className="min-w-0 flex-1"><b className="block text-sm">Available for rides</b><span className="block text-xs text-snow/55">{on ? "Keep this screen open. Requests ring out loud." : "Turn on to get nearby ride requests."}</span></span>
          <button type="button" role="switch" aria-checked={on} aria-label="Available for rides" disabled={busy} onClick={toggle} data-testid="ride-available"
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none ${on ? "bg-mint" : "bg-fg/15"}`}>
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,.3)] transition-transform duration-200 motion-reduce:transition-none ${on ? "translate-x-[22px]" : "translate-x-0.5"}`} />
          </button>
        </div>
        {err && <p role="alert" className="px-4 pb-3 text-xs text-alert">{err}</p>}
        {ride && (
          <div className="grid gap-3 border-t border-fg/[0.06] p-4" data-testid="driver-ride">
            <p className="text-[11px] font-semibold uppercase tracking-[.1em] text-snow/45">{ride.status === "in_progress" ? "On the ride" : ride.status === "arrived" ? "At the pickup" : "Going to pickup"}</p>
            <p className="font-semibold">{ride.rider}<span className="mx-1.5 text-snow/35">·</span><span className="font-normal text-snow/65">{ride.status === "in_progress" ? ride.drop : ride.pickup}</span></p>
            <p className="flex flex-wrap gap-x-3 text-xs text-snow/55"><span>{naira(ride.fareKobo)} · {ride.payment === "transfer" ? "Transfer" : "Cash"}</span>{ride.riderPhone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" aria-hidden />{ride.riderPhone}</span>}</p>
            <div className="grid grid-cols-2 gap-2">
              <a className="btn btn-soft" href={nav(ride.status === "in_progress" ? ride.dropAt : ride.pickupAt)} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4" aria-hidden />Navigate</a>
              {ride.status === "accepted" && <button className="btn btn-mint" disabled={busy} onClick={() => act(`/api/rides/driver/${ride.id}/step`, { step: "arrived" })}>I'm at pickup</button>}
              {ride.status === "arrived" && <button className="btn btn-mint" disabled={busy} onClick={() => act(`/api/rides/driver/${ride.id}/step`, { step: "in_progress" })}>Start ride</button>}
              {ride.status === "in_progress" && <button className="btn btn-mint" disabled={busy} onClick={() => act(`/api/rides/driver/${ride.id}/step`, { step: "completed" })}>Complete</button>}
            </div>
            {ride.status !== "in_progress" && <button className="justify-self-start text-xs text-snow/50 hover:text-alert" disabled={busy} onClick={() => act(`/api/rides/driver/${ride.id}/step`, { step: "cancel" })}>Cancel ride</button>}
          </div>
        )}
      </section>

      {offer && (
        <div className="fixed inset-0 z-[100] grid place-items-end bg-black/70 p-3 backdrop-blur-sm sm:place-items-center" role="alertdialog" aria-modal="true" aria-labelledby="offer-title" data-testid="ride-offer">
          <div className="sc-slide w-full max-w-md overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F1E35] to-[#0B1426] text-[#F4F6F8] shadow-[0_24px_60px_rgba(0,0,0,.5)] ring-1 ring-white/10">
            <div className="relative p-6 text-center">
              <div className="pointer-events-none absolute left-1/2 top-4 h-40 w-40 -translate-x-1/2 rounded-full bg-mint/20 blur-3xl" aria-hidden />
              <div className="relative mx-auto grid h-24 w-24 place-items-center">
                <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="50" cy="50" r="45" fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="6" /><circle cx="50" cy="50" r="45" fill="none" stroke="#3DDC97" strokeWidth="6" strokeLinecap="round" strokeDasharray={283} strokeDashoffset={283 * (1 - left / 30)} className="transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none" /></svg>
                <span className="text-3xl font-semibold tabular">{left}</span>
              </div>
              <h2 id="offer-title" className="relative mt-4 text-xl font-semibold">New ride request</h2>
              <p className="relative text-sm text-white/60">{offer.rider}{offer.toPickupM != null ? ` · ${dist(offer.toPickupM)} away` : ""}</p>
            </div>
            <div className="mx-5 grid gap-2 rounded-2xl bg-white/[0.06] p-4 text-sm">
              <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-mint" aria-hidden /><span><span className="block text-[11px] uppercase tracking-[.08em] text-white/45">Pickup</span>{offer.pickup}</span></p>
              <p className="flex items-start gap-2"><Navigation className="mt-0.5 h-4 w-4 shrink-0 text-white/60" aria-hidden /><span><span className="block text-[11px] uppercase tracking-[.08em] text-white/45">Drop-off · {dist(offer.distanceM)}</span>{offer.drop}</span></p>
              <p className="pt-1 text-lg font-semibold tabular">{naira(offer.fareKobo)} <span className="text-xs font-normal text-white/55">{offer.payment === "transfer" ? "Transfer" : "Cash"}</span></p>
            </div>
            <div className="grid grid-cols-[1fr_2fr] gap-3 p-5">
              <button className="btn h-14 rounded-2xl bg-white/10 text-white hover:bg-white/15" disabled={busy} onClick={() => act(`/api/rides/driver/${offer.id}/decline`)} data-testid="offer-decline"><X className="h-5 w-5" aria-hidden />Decline</button>
              <button className="btn btn-mint h-14 rounded-2xl text-base" disabled={busy} onClick={() => act(`/api/rides/driver/${offer.id}/accept`)} data-testid="offer-accept"><Check className="h-5 w-5" aria-hidden />Accept</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
