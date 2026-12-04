"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Result, type ActionResult } from "@/components/admin/ActionForm";
import { checkInMyTrip, endMyTrip, shareMyTrip, sosMyTrip, textMyNok, unshareMyTrip } from "./privateActions";

type Fix = { lat: number; lon: number; speed: number | null; heading: number | null; at: string };
const KEY = (id: string) => `sc-pfix-${id}`;

/**
 * The trip under way: follows the phone's location (fixes are buffered on the phone and sent every 20 s, or when the signal
 * comes back), with Check in, SOS, Share with family and End trip. Nothing here is shown to anyone but the traveller.
 */
export function PrivateLive({ tripId, code, dueCheckin, shared, hasNok }: { tripId: string; code: string; dueCheckin: boolean; shared: boolean; hasNok: boolean }) {
  const router = useRouter();
  const [gps, setGps] = useState<"waiting" | "on" | "denied" | "none">("waiting");
  const [last, setLast] = useState<{ lat: number; lon: number; at: number } | null>(null);
  const [queued, setQueued] = useState(0);
  const [res, setRes] = useState<ActionResult>({});
  const [pending, start] = useTransition();
  const [sosArm, setSosArm] = useState(false);
  const buf = useRef<Fix[]>([]);

  const save = () => { try { localStorage.setItem(KEY(tripId), JSON.stringify(buf.current.slice(-500))); } catch { /* storage full */ } setQueued(buf.current.length); };
  const flush = useCallback(async () => {
    if (!buf.current.length || !navigator.onLine) return;
    const batch = buf.current.slice(0, 200);
    try {
      const r = await fetch("/api/private/fix", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tripId, fixes: batch }) });
      if (r.ok) {
        buf.current = buf.current.slice(batch.length); save();
        const j = await r.json().catch(() => ({}));
        if (j.arrived || j.ended) { localStorage.removeItem(KEY(tripId)); router.refresh(); }
      }
    } catch { /* offline: keep the buffer */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, router]);

  useEffect(() => {
    try { buf.current = JSON.parse(localStorage.getItem(KEY(tripId)) ?? "[]"); } catch { buf.current = []; }
    setQueued(buf.current.length);
    if (!("geolocation" in navigator)) { setGps("none"); return; }
    let lastAt = 0;
    const id = navigator.geolocation.watchPosition((p) => {
      setGps("on");
      const now = Date.now();
      setLast({ lat: p.coords.latitude, lon: p.coords.longitude, at: now });
      if (now - lastAt < 15_000) return; // one fix every 15 s is plenty on a highway
      lastAt = now;
      buf.current.push({ lat: p.coords.latitude, lon: p.coords.longitude, speed: p.coords.speed != null ? Math.round(p.coords.speed * 3.6) : null, heading: p.coords.heading ?? null, at: new Date(now).toISOString() });
      save();
    }, (e) => setGps(e.code === e.PERMISSION_DENIED ? "denied" : "waiting"), { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 });
    const t = setInterval(flush, 20_000);
    const on = () => flush();
    window.addEventListener("online", on);
    return () => { navigator.geolocation.clearWatch(id); clearInterval(t); window.removeEventListener("online", on); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  const at = () => (last ? { lat: last.lat, lon: last.lon } : null);
  const run = (f: () => Promise<ActionResult>, refresh = true) => start(async () => { const r = await f(); setRes(r); if (refresh && !r.error) router.refresh(); });

  return (
    <div className="space-y-3" data-testid="private-live">
      <div className="flex items-center gap-2 text-xs">
        <span className={`h-2 w-2 rounded-full ${gps === "on" ? "bg-mint" : gps === "denied" ? "bg-alert" : "bg-amber"}`} />
        <span className="text-snow/70">{gps === "on" ? `Location on${last ? ` · ${new Date(last.at).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })} WAT` : ""}` : gps === "denied" ? "Location is blocked. Allow it in your browser so we can follow your trip." : gps === "none" ? "This phone cannot share location." : "Finding your location…"}</span>
        {queued > 0 && <span className="ml-auto text-snow/45">{queued} waiting for signal</span>}
      </div>
      {dueCheckin && <p className="rounded-lg bg-amber/10 p-2 text-sm text-amber ring-1 ring-amber/30">Time to check in: tap “I’m OK”.</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-primary" disabled={pending} onClick={() => run(() => checkInMyTrip(tripId, at()))} data-testid="private-checkin">I’m OK</button>
        <button className="btn btn-ghost" disabled={pending} onClick={() => run(() => shareMyTrip(tripId), false)}>Share with family</button>
        {hasNok && <button className="btn btn-ghost" disabled={pending} onClick={() => run(() => textMyNok(tripId))}>Text my next of kin</button>}
        {shared && <button className="btn btn-ghost" disabled={pending} onClick={() => run(() => unshareMyTrip(tripId))}>Stop sharing</button>}
      </div>
      {!sosArm ? (
        <button className="btn w-full bg-alert py-4 text-lg font-bold text-white" onClick={() => setSosArm(true)} data-testid="private-sos">SOS</button>
      ) : (
        <div className="rounded-xl bg-alert/15 p-3 ring-1 ring-alert/40">
          <p className="text-sm">Send an SOS to the 24/7 control room with your location?</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button className="btn bg-alert font-bold text-white" disabled={pending} onClick={() => { setSosArm(false); run(async () => { await flush(); return sosMyTrip(tripId, at()); }, false); }} data-testid="private-sos-confirm">Send SOS</button>
            <button className="btn btn-ghost" onClick={() => setSosArm(false)}>Cancel</button>
          </div>
        </div>
      )}
      <button className="btn btn-ghost w-full" disabled={pending} onClick={() => { if (window.confirm(`End trip ${code}? Tracking stops.`)) run(async () => { await flush(); localStorage.removeItem(KEY(tripId)); return endMyTrip(tripId); }); }}>I have arrived · end trip</button>
      <Result s={res} />
    </div>
  );
}
