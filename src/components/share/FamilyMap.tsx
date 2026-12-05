"use client";
import { useEffect, useState } from "react";
import MapView, { type MapData } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";

type Live = {
  lon: number | null; lat: number | null; heading: number | null; speedKph: number | null;
  first: string; status: string; path?: [number, number][]; private?: boolean; plate?: string | null; updatedAt?: string | null;
};

export function FamilyMap({ token, config, initial }: { token: string; config: MapClientConfig; initial: Live }) {
  const [live, setLive] = useState(initial);
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/share/${encodeURIComponent(token)}/live`, { cache: "no-store" });
        if (r.ok) { const j = await r.json(); if (j && j.lat != null) setLive((s) => ({ ...s, ...j })); }
      } catch { /* offline */ }
    }, 8000);
    return () => clearInterval(t);
  }, [token]);
  if (live.lat == null || live.lon == null) {
    return <div className="grid h-56 place-items-center bg-fg/[0.04] text-sm text-snow/55">Waiting for a live position.</div>;
  }
  const data: MapData = {
    vehicles: [{
      id: "this", label: live.private ? live.first : (live.plate || live.first), lon: live.lon, lat: live.lat,
      heading: live.heading, state: "ok", kind: live.private ? "car" : "bus",
      hover: { plate: live.plate ?? undefined, private: !!live.private, status: live.status, speedKph: live.speedKph, lastFixAt: live.updatedAt },
    }],
    routes: live.path && live.path.length > 1 ? [{ id: "route", path: live.path }] : [],
  };
  return (
    <div className="h-56 overflow-hidden" data-testid="family-map">
      <MapView config={config} data={data} center={[live.lon, live.lat]} zoom={11} fitTo={[[live.lon, live.lat]]} persistView={false} showToggle={false} className="h-full w-full" />
    </div>
  );
}
