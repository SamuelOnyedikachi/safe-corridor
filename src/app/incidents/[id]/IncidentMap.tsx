"use client";
import { LANDMARK_ICON, isLandmarkKind } from "@/lib/landmarkKinds";
import { useEffect, useMemo, useState } from "react";
import MapView, { type LngLat, type MapLine } from "@/components/MapView";
import type { MapClientConfig } from "@/lib/map/config";

export interface ReplayFrame { t: number; lon: number; lat: number; offM: number; snapped: boolean }
export interface ReplayData { raw: LngLat[]; clean: LngLat[]; segments: { from: number; to: number; maxOffM: number; points: LngLat[] }[]; frames: ReplayFrame[]; removed: number; bufferM: number }
const hhmm = (ms: number) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(ms));

/** Incident map with a replay: raw fixes (grey), the cleaned trail snapped to the road (green), deviation stretches (red) and a time scrubber. */
export default function IncidentMap({ config, route, point, replay, landmarks, raisedAt, nearby = [] }: {
  config: MapClientConfig; route: LngLat[]; point: LngLat | null; replay: ReplayData | null; raisedAt: number;
  landmarks: { id: string; name: string; lon: number; lat: number; kind?: string }[];
  nearby?: { id: string; name: string; lon: number; lat: number }[];
}) {
  const frames = replay?.frames ?? [];
  const startAt = useMemo(() => { const i = frames.findIndex((f) => f.t >= raisedAt); return i < 0 ? frames.length - 1 : i; }, [frames, raisedAt]);
  // The playhead is fractional, so the vehicle glides between fixes instead of hopping from one to the next.
  const [fi, setFi] = useState(Math.max(0, startAt));
  const i = Math.max(0, Math.min(frames.length - 1, Math.floor(fi)));
  const setI = (n: number) => setFi(n);
  const [playing, setPlaying] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = 0;
    const loop = (ts: number) => {
      const dt = last ? Math.min(100, ts - last) : 0; last = ts;
      let done = false;
      setFi((x) => { const n = x + dt / 120; if (n >= frames.length - 1) { done = true; return frames.length - 1; } return n; });
      if (done) setPlaying(false); else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, frames.length]);
  const f = frames[i];
  const g = frames[Math.min(frames.length - 1, i + 1)];
  const frac = Math.max(0, Math.min(1, fi - i));
  const here = f ? { lon: f.lon + ((g?.lon ?? f.lon) - f.lon) * frac, lat: f.lat + ((g?.lat ?? f.lat) - f.lat) * frac } : null;
  const [fit] = useState<LngLat[]>(() => (replay?.clean.length ? replay.clean : point ? [point, ...nearby.map((n) => [n.lon, n.lat] as LngLat)] : route));
  const lines: MapLine[] = [];
  if (replay) {
    if (showRaw) lines.push({ id: "raw", path: replay.raw, color: "#9AA8BC", width: 1.5, dashed: true, opacity: 0.7, title: "Raw fixes", kicker: "Replay" });
    lines.push({ id: "clean", path: replay.clean, color: "#3DDC97", width: 3, title: "Cleaned trail", kicker: "Replay" });
    replay.segments.forEach((s, k) => lines.push({ id: `dev${k}`, path: s.points, color: "#FF5A5F", width: 4.5, title: "Deviation", kicker: "Replay" }));
  }
  return (
    <>
      <MapView config={config} fitTo={fit} data={{
        routes: route.length ? [{ id: "r", path: route }] : [], lines,
        points: [
          ...landmarks.map((l) => ({ id: l.id, lon: l.lon, lat: l.lat, label: l.name, kind: "landmark" as const, lmKind: l.kind, color: LANDMARK_ICON[isLandmarkKind(l.kind) ? l.kind : "other"].color })),
          ...nearby.map((n) => ({ id: `n-${n.id}`, lon: n.lon, lat: n.lat, label: n.name, kind: "nearby" as const })),
          ...(point ? [{ id: "i", lon: point[0], lat: point[1], label: "Alert", kind: "incident" as const }] : []),
          ...(here ? [{ id: "replay", lon: here.lon, lat: here.lat, label: "Vehicle", kind: "replay" as const }] : []),
        ],
      }} />
      {replay && frames.length > 1 && (
        <div className="absolute inset-x-3 bottom-12 z-10 rounded-xl bg-night/92 p-3 text-snow shadow-xl ring-1 ring-line backdrop-blur sm:inset-x-auto sm:left-3 sm:w-[440px]">
          <div className="flex items-center gap-3">
            <button onClick={() => { if (i >= frames.length - 1) setI(0); setPlaying((p) => !p); }} className="grid h-9 w-9 place-items-center rounded-full bg-mint/20 text-mint ring-1 ring-mint/40" aria-label={playing ? "Pause replay" : "Play replay"}>
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">{playing ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5l11 7-11 7z" />}</svg>
            </button>
            <div className="min-w-0 flex-1">
              <input type="range" min={0} max={frames.length - 1} value={i} onChange={(e) => { setPlaying(false); setI(Number(e.target.value)); }} className="w-full accent-[#3DDC97]" aria-label="Replay time" />
              <div className="flex justify-between text-[11px] text-snow/55 tabular"><span>{hhmm(frames[0].t)}</span><span className="font-semibold text-snow">{f ? hhmm(f.t) : ""}</span><span>{hhmm(frames[frames.length - 1].t)}</span></div>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-snow/60">
            {f && <span className={f.snapped ? "" : "font-semibold text-[#FF8A8E]"}>{f.snapped ? "On route" : `${Math.round(f.offM)} m off route`}</span>}
            <span><i className="mr-1 inline-block h-0.5 w-3 bg-[#3DDC97] align-middle" />Cleaned trail</span>
            <span><i className="mr-1 inline-block h-0.5 w-3 bg-[#FF5A5F] align-middle" />Off route ({replay.segments.length})</span>
            <label className="flex items-center gap-1"><input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} />Raw fixes</label>
            {replay.removed > 0 && <span title="Out-of-order, duplicate or impossible-speed fixes">{replay.removed} bad fixes removed</span>}
          </div>
        </div>
      )}
    </>
  );
}
