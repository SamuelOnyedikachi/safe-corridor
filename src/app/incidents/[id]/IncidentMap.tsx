"use client";
import MapView, { type LngLat } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";
export default function IncidentMap({ config, route, track, point }: { config: MapClientConfig; route: LngLat[]; track: LngLat[]; point: LngLat | null }) {
  const fit = track.length ? track.slice(-30) : point ? [point] : route;
  return <MapView config={config} variant="dark" fitTo={fit} data={{
    routes: [{ id: "r", path: route }, ...(track.length > 1 ? [{ id: "t", path: track, highlight: true }] : [])],
    points: point ? [{ id: "i", lon: point[0], lat: point[1], label: "Alert", kind: "incident" }] : [],
  }} />;
}
