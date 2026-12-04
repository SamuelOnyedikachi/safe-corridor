"use client";
import { useEffect, useRef, useState } from "react";
import MapView, { type LngLat } from "@/components/MapView";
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

  if (!trip) return <div className="p-6 text-center">{alerts.map((a) => <div key={a.id} data-testid="proximity-banner" className="mb-4 rounded-xl bg-alert p-4 text-left text-white"><p className="text-sm font-semibold">{a.body}</p><button onClick={() => ack(a.id)} className="btn mt-2 w-full bg-white text-alert">Acknowledge</button></div>)}<h1 className="text-xl font-semibold">No trip assigned</h1><p className="mt-2 text-ink/60">Your park clerk assigns trips. Pull down to refresh.</p></div>;
  return (
    <div className="flex flex-1 flex-col">
      {alerts.length > 0 && (
        <div role="alertdialog" aria-live="assertive" data-testid="proximity-banner" className="sticky top-0 z-30 space-y-2 bg-alert p-4 text-white shadow-xl">
          {alerts.map((a) => (
            <div key={a.id} className="space-y-2">
              <p className="text-sm font-semibold leading-snug">{a.body}</p>
              <button onClick={() => ack(a.id)} className="btn w-full bg-white font-semibold text-alert">Acknowledge</button>
            </div>
          ))}
        </div>
      )}
      <div className="bg-night p-4 text-snow">
        <p className="text-xs uppercase tracking-wider text-snow/50">{trip.plate} · <span className="capitalize">{trip.status}</span></p>
        <h1 className="text-2xl font-semibold tabular">{trip.code}</h1>
        <p className="text-sm text-snow/70">{trip.origin} → {trip.destination}</p>
      </div>
      <div className="relative h-56 shrink-0">
        <MapView config={config} variant="light" showToggle={false} data={{ routes: [{ id: "r", path: trip.path, highlight: true }], points: last ? [{ id: "me", lat: last.lat, lon: last.lon, label: "You", kind: "me" }] : [] }} fitTo={trip.path} />
      </div>
      <div className="flex-1 space-y-4 p-4">
        <div className="card flex items-center justify-between p-4">
          <div><p className="font-semibold">{sharing ? "Sharing location" : "Location off"}</p><p className="text-xs text-ink/60">{last ? `Last fix ${new Date(last.at).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos" })}` : "Turn on before departure"}{queued ? ` · ${queued} waiting for signal` : ""}</p></div>
          {!sharing ? <button onClick={start} className="btn btn-safe">Start</button> : <span className="h-3 w-3 rounded-full bg-safe pulse" />}
        </div>
        {panic === "idle" && (
          <button onClick={() => { setCount(10); setPanic("counting"); }} className="btn btn-alert h-28 w-full !rounded-2xl text-2xl font-semibold">PANIC</button>
        )}
        {panic === "counting" && (
          <div className="card p-5 text-center">
            <p className="text-sm text-ink/60">Sending silent alarm in</p>
            <p className="text-5xl font-semibold text-alert tabular">{count}</p>
            <button onClick={() => setPanic("idle")} className="btn btn-ink mt-3 w-full">Stop. It was a mistake</button>
          </div>
        )}
        {panic === "sent" && (
          <div className="card space-y-3 p-5">
            <p className="text-center font-semibold">Alarm sent</p>
            <p className="text-center text-xs text-ink/60">To cancel, enter your PIN.</p>
            <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={6} className="field text-center text-2xl tracking-[.5em]" />
            <button onClick={cancelWithPin} disabled={pin.length < 4} className="btn btn-ink w-full">Cancel alarm</button>
          </div>
        )}
        {pinMsg && <p className="text-center text-sm text-ink/70">{pinMsg}</p>}
        <div className="card p-4">
          <p className="font-semibold">Messages</p>
          <ul className="mt-2 max-h-40 space-y-2 overflow-auto text-sm">
            {msgs.length === 0 && <li className="text-ink/50">No messages yet.</li>}
            {msgs.slice().reverse().map((m) => (
              <li key={m.id} className={m.mine ? "text-right" : ""}>
                <span className="text-xs text-ink/45">{m.mine ? "You" : (m.from ?? "Control")} · {new Date(m.at).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })}</span>
                <div>{m.body}</div>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <input value={reply} onChange={(e) => setReply(e.target.value)} className="field flex-1" placeholder="Reply to the control room" />
            <button type="button" className="btn btn-ink btn-sm" disabled={!reply.trim()} onClick={sendReply}>Send</button>
          </div>
        </div>
        <p className="text-center text-xs text-ink/50">Under threat? Enter your duress PIN on the cancel screen. It looks like a normal cancel.</p>
      </div>
    </div>
  );
}
