"use client";
import { useState } from "react";
import MapView from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";

/** Tap the map (or use the phone's location) to drop a pin. Posts `${name}Lat` and `${name}Lon`. */
export function PinPicker({ config, name = "base", defaultAt = null }: { config: MapClientConfig; name?: string; defaultAt?: [number, number] | null }) {
  const [at, setAt] = useState<[number, number] | null>(defaultAt);
  const [msg, setMsg] = useState<string | null>(null);
  const here = () => {
    if (!("geolocation" in navigator)) { setMsg("This device cannot share its location."); return; }
    setMsg("Finding you…");
    navigator.geolocation.getCurrentPosition((p) => { setAt([Number(p.coords.longitude.toFixed(5)), Number(p.coords.latitude.toFixed(5))]); setMsg(null); }, () => setMsg("Location blocked. Tap the map instead."), { enableHighAccuracy: true, timeout: 15_000 });
  };
  return (
    <div>
      <div className="relative h-56 overflow-hidden rounded-xl ring-1 ring-fg/10" data-testid="pin-picker">
        <MapView config={config} showToggle={false} onMapClick={(p) => setAt([Number(p[0].toFixed(5)), Number(p[1].toFixed(5))])}
          data={{ points: at ? [{ id: "pin", lon: at[0], lat: at[1], label: "Base", kind: "me" }] : [] }} />
      </div>
      <div className="mt-1 flex items-center gap-3 text-xs text-snow/60">
        <button type="button" className="underline" onClick={here}>Use my location</button>
        <span>{at ? `Pin: ${at[1].toFixed(5)}, ${at[0].toFixed(5)}` : "Tap the map on your base (or leave it and we use the LGA centre)."}</span>
        {at && <button type="button" className="underline" onClick={() => setAt(null)}>Clear</button>}
        {msg && <span>{msg}</span>}
      </div>
      <input type="hidden" name={`${name}Lat`} value={at ? at[1] : ""} />
      <input type="hidden" name={`${name}Lon`} value={at ? at[0] : ""} />
    </div>
  );
}
