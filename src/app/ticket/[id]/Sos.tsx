"use client";
import { useRef, useState } from "react";

export function Sos({ pid, t, live }: { pid: string; t: string; live: boolean }) {
  const [state, setState] = useState<"idle" | "holding" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const send = async () => {
    setState("sending");
    const pos = await new Promise<GeolocationPosition | null>((res) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 5000 }) : res(null));
    const r = await fetch("/api/ticket/sos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pid, t, lat: pos?.coords.latitude ?? null, lon: pos?.coords.longitude ?? null }) });
    const j = await r.json();
    if (r.ok) { setState("sent"); setMsg(`Silent alert sent. Reference ${j.ref}. The control room is checking. Stay calm and keep your phone hidden.`); }
    else { setState("error"); setMsg(j.error ?? "Could not send. Call 112."); }
  };
  if (!live) return <p className="text-center text-xs text-snow/50">The SOS button works while the trip is on the road.</p>;
  return (
    <div className="text-center">
      <button
        onPointerDown={() => { setState("holding"); timer.current = setTimeout(send, 3000); }}
        onPointerUp={() => { clearTimeout(timer.current); setState((s) => (s === "holding" ? "idle" : s)); }}
        onPointerLeave={() => { clearTimeout(timer.current); setState((s) => (s === "holding" ? "idle" : s)); }}
        disabled={state === "sending" || state === "sent"}
        className={`h-24 w-24 select-none rounded-full text-lg font-semibold text-white shadow-lg transition ${state === "holding" ? "scale-95 bg-alert pulse" : state === "sent" ? "bg-mute" : "bg-alert"}`}>
        SOS
      </button>
      <p className="mt-2 text-xs text-snow/60">{state === "holding" ? "Keep holding…" : "Hold for 3 seconds to send a silent alert"}</p>
      {msg && <p className={`mt-2 text-sm font-medium ${state === "sent" ? "text-safe" : "text-alert"}`}>{msg}</p>}
    </div>
  );
}
