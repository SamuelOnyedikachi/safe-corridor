"use client";
import { useEffect, useRef, useState } from "react";
import MapView, { type LngLat } from "@/components/MapView";
import { LocateFixed, MessageSquare, Send, Siren, TriangleAlert } from "lucide-react";
import type { MapClientConfig } from "@/lib/map/config";

type Trip = { id: string; code: string; status: string; origin: string; destination: string; plate: string; path: LngLat[] } | null;
type Q = { lat: number; lon: number; speed: number | null; heading: number | null; at: string };
const QKEY = "sc-fix-queue";

export default function DriverApp({ trip, config }: { trip: Trip; config: MapClientConfig }) {
  const [sharing, setSharing] = useState(false);
  const [last, setLast] = useState<{ lat: number; lon: number; at: number } | null>(null);
  const [queued, setQueued] = useState(0);
  const [msgs, setMsgs] = useState<{ id: string; body: string; at: string; from: string | null; mine: boolean }[]>([]);
  const [reply, setReply] = useState("");
  const [alerts, setAlerts] = useState<{ id: string; body: string; at: string }[]>([]);
  const [panic, setPanic] = useState<"idle" | "counting" | "sent">("idle");
  const [count, setCount] = useState(10);
  const [pin, setPin] = useState("");
  const [pinMsg, setPinMsg] = useState("");
  const watch = useRef<number | null>(null);
  const lastSent = useRef(0);

  const flush = async () => {
    const q: Q[] = JSON.parse(localStorage.getItem(QKEY) ?? "[]");
    while (q.length) {
      const f = q[0];
      const r = await fetch("/api/driver/fix", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f) }).catch(() => null);
      if (!r || !r.ok) break;
      q.shift();
    }
    localStorage.setItem(QKEY, JSON.stringify(q)); setQueued(q.length);
  };

  const onPos = (p: GeolocationPosition) => {
    const now = Date.now();
    setLast({ lat: p.coords.latitude, lon: p.coords.longitude, at: now });
    if (now - lastSent.current < 15000) return;
    lastSent.current = now;
    const q: Q[] = JSON.parse(localStorage.getItem(QKEY) ?? "[]");
    q.push({ lat: p.coords.latitude, lon: p.coords.longitude, speed: p.coords.speed != null ? p.coords.speed * 3.6 : null, heading: p.coords.heading, at: new Date(p.timestamp).toISOString() });
    localStorage.setItem(QKEY, JSON.stringify(q.slice(-2000)));
    flush();
  };

  const start = () => {
    if (!navigator.geolocation) return alert("This phone cannot share location.");
    watch.current = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 10000 });
    setSharing(true);
  };
  useEffect(() => { const t = setInterval(flush, 30000); addEventListener("online", flush); return () => { clearInterval(t); removeEventListener("online", flush); if (watch.current != null) navigator.geolocation.clearWatch(watch.current); }; }, []);

  const loadMsgs = async () => {
    const r = await fetch("/api/driver/messages").catch(() => null);
    if (!r || !r.ok) return;
    const j = await r.json();
    setMsgs(j.messages ?? []);
    setAlerts(j.alerts ?? []);
  };
  const ack = async (id: string) => {
    await fetch("/api/driver/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ack: id }) }).catch(() => null);
    setAlerts((a) => a.filter((x) => x.id !== id));
    loadMsgs();
  };
  useEffect(() => { if (alerts.length && typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.([300, 150, 300]); }, [alerts.length]);
  useEffect(() => { loadMsgs(); const t = setInterval(loadMsgs, 8000); return () => clearInterval(t); }, []);
  const sendReply = async () => {
    const last = msgs.find((m) => !m.mine);
    await fetch("/api/driver/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: reply, replyToId: last?.id }) });
    setReply("");
    loadMsgs();
  };

  useEffect(() => {
    if (panic !== "counting") return;
    if (count <= 0) {
      fetch("/api/driver/panic", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lat: last?.lat ?? null, lon: last?.lon ?? null }) }).then(() => setPanic("sent"));
      return;
    }
    const t = setTimeout(() => setCount((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [panic, count, last]);

  const cancelWithPin = async () => {
    const r = await fetch("/api/driver/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) });
    const j = await r.json();
    if (r.ok) { setPanic("idle"); setPin(""); setPinMsg(j.message); } else setPinMsg(j.error);
  };

  const hhmm = (ms: number | string) => new Date(ms).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" });
  const banner = alerts.length > 0 && (
    <div role="alertdialog" aria-live="assertive" aria-label="Proximity alert" data-testid="proximity-banner" className="sticky top-[calc(3.5rem+env(safe-area-inset-top)+.5rem)] z-30 space-y-3 rounded-2xl bg-alert p-4 text-white shadow-[0_18px_40px_-18px_rgba(229,72,77,.9)]">
      {alerts.map((a) => (
        <div key={a.id} className="space-y-3">
          <div className="flex gap-3">
            <span className="sc-ico tint-solid-alert" aria-hidden><TriangleAlert /></span>
            <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-white/75">Alert · {hhmm(a.at)} WAT</p><p className="mt-0.5 text-[15px] font-semibold leading-snug">{a.body}</p></div>
          </div>
          <button onClick={() => ack(a.id)} className="btn btn-lg w-full bg-white font-semibold text-alert hover:bg-white/90">Acknowledge</button>
        </div>
      ))}
    </div>
  );
  if (!trip) return (
    <div className="space-y-3">
      {banner}
      <div className="card flex flex-col items-center px-6 py-10 text-center"><span className="sc-ico sc-ico-lg text-snow/60" aria-hidden><Siren /></span><h2 className="mt-3 text-lg font-semibold">No trip assigned</h2><p className="mt-1 text-sm text-snow/55">Your next trip appears here when the park assigns it.</p></div>
    </div>
  );
  return (
    <div className="space-y-3">
      {banner}
      <section className="card overflow-hidden" data-testid="driver-trip">
        <div className="flex items-start justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">{trip.plate}</p>
            <h2 className="mt-0.5 text-2xl font-semibold tabular leading-tight">{trip.code}</h2>
            <p className="mt-0.5 text-sm text-snow/70">{trip.origin} <span className="text-snow/35">→</span> {trip.destination}</p>
          </div>
          <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${trip.status === "departed" ? "bg-mint/15 text-mint ring-mint/25" : "bg-sky/15 text-sky ring-sky/25"}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{trip.status === "departed" ? "On the road" : trip.status.charAt(0).toUpperCase() + trip.status.slice(1)}</span>
        </div>
        <div className="relative h-52 border-t border-fg/[0.06]">
          <MapView config={config} showToggle={false} persistView={false} data={{ routes: [{ id: "r", path: trip.path, highlight: true }], points: last ? [{ id: "me", lat: last.lat, lon: last.lon, label: "You", kind: "me" }] : [] }} fitTo={trip.path} />
        </div>
      </section>
      <section className="card flex items-center gap-3 p-4" data-testid="driver-location">
        <span className={`sc-ico ${sharing ? "tint-mint" : "tint-amber"}`} aria-hidden><LocateFixed /></span>
        <div className="min-w-0 flex-1"><p className="font-semibold">{sharing ? "Sharing location" : "Location off"}</p><p className="text-xs text-snow/55">{last ? `Last fix ${hhmm(last.at)} WAT` : "Turn on before departure"}{queued ? ` · ${queued} waiting for signal` : ""}</p></div>
        {!sharing ? <button onClick={start} className="btn btn-primary px-5">Start</button> : <span className="relative mr-1 h-3 w-3 rounded-full bg-mint pulse" aria-label="Live" />}
      </section>
      {panic === "idle" && (
        <button onClick={() => { setCount(10); setPanic("counting"); }} data-testid="driver-panic" className="btn btn-alert flex h-28 w-full flex-col !gap-1 !rounded-3xl text-2xl font-bold tracking-wide shadow-[0_18px_40px_-20px_rgba(229,72,77,.9)]">
          <Siren className="h-7 w-7" aria-hidden />PANIC
        </button>
      )}
      {panic === "counting" && (
        <div className="card p-5 text-center" role="alert" data-testid="driver-panic-countdown">
          <p className="text-sm text-snow/60">Sending silent alarm in</p>
          <div className="mx-auto mt-3 grid h-24 w-24 place-items-center rounded-full bg-alert/12 ring-4 ring-alert/40 sc-sos-ring"><span className="text-5xl font-semibold text-alert tabular">{count}</span></div>
          <button onClick={() => setPanic("idle")} className="btn btn-lg btn-soft mt-4 w-full">Stop. It was a mistake</button>
        </div>
      )}
      {panic === "sent" && (
        <div className="card space-y-3 p-5" data-testid="driver-panic-sent">
          <div className="flex flex-col items-center text-center"><span className="sc-ico sc-ico-lg tint-alert" aria-hidden><Siren /></span><p className="mt-2 font-semibold">Alarm sent</p><p className="text-xs text-snow/60">To cancel, enter your PIN.</p></div>
          <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={6} aria-label="PIN" className="field text-center text-2xl tracking-[.5em]" />
          <button onClick={cancelWithPin} disabled={pin.length < 4} className="btn btn-lg btn-soft w-full">Cancel alarm</button>
        </div>
      )}
      {pinMsg && <p className="text-center text-sm text-snow/70">{pinMsg}</p>}
      <section className="card p-4">
        <div className="mb-3 flex items-center gap-2.5"><span className="sc-ico sc-ico-sm" aria-hidden><MessageSquare /></span><h2 className="text-sm font-semibold">Messages</h2></div>
        <ul className="max-h-48 space-y-2 overflow-auto text-sm">
          {msgs.length === 0 && <li className="rounded-xl bg-fg/[0.04] px-3 py-3 text-center text-snow/50">No messages yet.</li>}
          {msgs.slice().reverse().map((m) => (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : ""}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 ${m.mine ? "rounded-br-md bg-mint/15" : "rounded-bl-md bg-fg/[0.06]"}`}>
                <span className="block text-[11px] text-snow/45">{m.mine ? "You" : (m.from ?? "Control")} · {hhmm(m.at)}</span>
                <span className="block">{m.body}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex gap-2">
          <input value={reply} onChange={(e) => setReply(e.target.value)} className="field flex-1" placeholder="Reply to the control room" aria-label="Reply to the control room" />
          <button type="button" className="btn btn-primary !px-3.5" disabled={!reply.trim()} onClick={sendReply} aria-label="Send"><Send className="h-4 w-4" /></button>
        </div>
      </section>
      <p className="px-1 text-center text-xs text-snow/50">Under threat? Use your duress PIN to cancel.</p>
    </div>
  );
}
