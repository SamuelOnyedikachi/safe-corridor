"use client";
/**
 * Map replay state in the browser: one shared store for the media bar, the replay map layers, Query area and Ask AI.
 * Chunks (one hour each) are fetched around the playhead first, then the rest of the window in the background.
 * The playhead advances with requestAnimationFrame while playing; positions are interpolated per frame by the layer.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { CHUNK_MS, HOUR, MIN, chunkStarts, isLoaded, jumpMs, markersIn, mergeChunks, nextMarker, stepMs, type ReplayChunk, type ReplayData, type ReplayMarker } from "@/lib/replay/core";

export type BBox = [number, number, number, number];
export interface ReplayState {
  active: boolean; playing: boolean; speed: number; t: number; from: number; to: number; spanH: number;
  geofenceId: string | null; geofenceName: string | null;
  data: ReplayData | null; markers: ReplayMarker[]; pending: number; error: string | null; retentionFrom: number | null;
  /** Bumped when the data changes (layers redraw static parts only then). */
  rev: number;
}
export const SPANS = [1, 3, 6, 12, 24] as const;
const INITIAL: ReplayState = { active: false, playing: false, speed: 60, t: 0, from: 0, to: 0, spanH: 3, geofenceId: null, geofenceName: null, data: null, markers: [], pending: 0, error: null, retentionFrom: null, rev: 0 };
let s: ReplayState = INITIAL;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const set = (p: Partial<ReplayState>) => { s = { ...s, ...p }; emit(); };
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const getReplay = () => s;
export function useReplay(): ReplayState { return useSyncExternalStore(sub, () => s, () => INITIAL); }
/** A single field, so pages re-render only when it changes (not on every animation frame). */
export function useReplayField<K extends keyof ReplayState>(k: K): ReplayState[K] { return useSyncExternalStore(sub, () => s[k], () => INITIAL[k]); }
export const subscribeReplay = sub;

/* ---------------- loading ---------------- */
const inflight = new Map<string, Promise<void>>();
let epoch = 0;
const keyOf = (start: number) => `${s.geofenceId ?? "-"}:${start}`;
const failed = new Set<string>();

async function loadChunk(start: number, my: number) {
  const k = keyOf(start);
  if (inflight.has(k)) return inflight.get(k);
  const end = Math.min(start + CHUNK_MS, Date.now());
  if (end <= start) return;
  const p = (async () => {
    set({ pending: s.pending + 1 });
    try {
      const q = new URLSearchParams({ from: String(start), to: String(end) });
      if (s.geofenceId) q.set("geofence", s.geofenceId);
      const r = await fetch(`/api/replay?${q}`, { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; chunk?: ReplayChunk; label?: string | null; error?: string };
      if (my !== epoch) return;
      if (!r.ok || !j.chunk) { failed.add(k); set({ error: j.error ?? "Replay data could not be loaded." }); return; }
      const data = mergeChunks([j.chunk], s.data ?? undefined);
      set({ data, markers: markersIn(data, s.from, s.to), rev: s.rev + 1, error: null, geofenceName: j.label ?? s.geofenceName, retentionFrom: j.chunk.retentionFrom ?? s.retentionFrom });
    } catch { if (my === epoch) { failed.add(k); set({ error: "Replay data could not be loaded. Check the connection." }); } }
    finally { inflight.delete(k); if (my === epoch) set({ pending: Math.max(0, s.pending - 1) }); }
  })();
  inflight.set(k, p);
  return p;
}

/** Fetch what the window still needs: the chunk under the playhead first, then outwards, two at a time. */
async function ensureLoaded() {
  if (!s.active) return;
  const my = epoch;
  const now = Date.now();
  const starts = chunkStarts(s.from, Math.min(s.to, now)).filter((c) => {
    const end = Math.min(c + CHUNK_MS, now);
    return !(s.data && isLoaded(s.data.loaded, c, end - 30_000)) && !failed.has(keyOf(c));
  });
  starts.sort((a, b) => Math.abs(a + CHUNK_MS / 2 - s.t) - Math.abs(b + CHUNK_MS / 2 - s.t));
  const queue = starts.slice();
  const worker = async () => { while (queue.length && my === epoch) await loadChunk(queue.shift()!, my); };
  await Promise.all([worker(), worker()]);
}

/* ---------------- playback ---------------- */
let raf = 0, last = 0;
function loop(ts: number) {
  if (!s.playing) { raf = 0; return; }
  const dt = last ? Math.min(250, ts - last) : 0;
  last = ts;
  const end = Math.min(s.to, Date.now());
  // Wait at a chunk edge that is still loading rather than racing ahead over empty map.
  const ahead = Math.min(end, s.t + Math.max(MIN, dt * s.speed));
  if (s.pending > 0 && (!s.data || !isLoaded(s.data.loaded, Math.floor(s.t / CHUNK_MS) * CHUNK_MS, Math.min(ahead, Date.now() - 30_000)))) { raf = requestAnimationFrame(loop); return; }
  const t = s.t + dt * s.speed;
  if (t >= end) { set({ t: end, playing: false }); raf = 0; syncUrl(); return; }
  set({ t });
  raf = requestAnimationFrame(loop);
}
function startLoop() { if (!raf && typeof window !== "undefined") { last = 0; raf = requestAnimationFrame(loop); } }

/* ---------------- URL (shareable replay links) ---------------- */
let urlTimer: ReturnType<typeof setTimeout> | undefined;
function syncUrl() {
  if (typeof window === "undefined") return;
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => {
    const u = new URL(window.location.href);
    if (s.active) { u.searchParams.set("replay", new Date(Math.round(s.t / 1000) * 1000).toISOString()); if (s.geofenceId) u.searchParams.set("zone", s.geofenceId); else u.searchParams.delete("zone"); }
    else { u.searchParams.delete("replay"); u.searchParams.delete("zone"); }
    window.history.replaceState(window.history.state, "", u.toString());
  }, 300);
}

/* ---------------- actions ---------------- */
function windowAround(t: number, spanH: number): { from: number; to: number } {
  const now = Date.now();
  const span = spanH * HOUR;
  let to = Math.min(now, Math.ceil((t + span / 3) / (15 * MIN)) * 15 * MIN);
  if (to - t < 5 * MIN) to = Math.min(now, t + 5 * MIN);
  let from = to - span;
  if (from > t) from = t;
  if (to === now && now - from < span) from = now - span;
  return { from, to };
}

export const replay = {
  /** Enter replay at a time (default: an hour ago), optionally scoped to one geofence and its surroundings. */
  enter(opts: { t?: number; geofenceId?: string | null; spanH?: number; play?: boolean } = {}) {
    epoch++; inflight.clear(); failed.clear();
    const now = Date.now();
    const t = Math.min(now - 30_000, opts.t ?? now - HOUR);
    const spanH = opts.spanH ?? s.spanH;
    set({ ...INITIAL, speed: s.speed, spanH, active: true, t, ...windowAround(t, spanH), geofenceId: opts.geofenceId ?? null, playing: false });
    syncUrl();
    void ensureLoaded();
    // Opens already playing, unless a shared link or a page asked for a particular moment (those stay paused).
    if (opts.play ?? opts.t == null) replay.play();
  },
  /** Back to live. `keepUrl` when the page is going away (navigation), so the next page's address is left alone. */
  exit(opts: { keepUrl?: boolean } = {}) { epoch++; inflight.clear(); failed.clear(); if (raf) cancelAnimationFrame(raf); raf = 0; clearTimeout(urlTimer); set({ ...INITIAL, speed: s.speed, spanH: s.spanH }); if (!opts.keepUrl) syncUrl(); },
  play() {
    if (!s.active) return;
    const end = Math.min(s.to, Date.now());
    if (s.t >= end - 1000) set({ t: s.from });
    set({ playing: true }); startLoop();
  },
  pause() { set({ playing: false }); syncUrl(); },
  toggle() { if (s.playing) replay.pause(); else replay.play(); },
  setSpeed(speed: number) { set({ speed }); },
  /** Move the playhead; re-centres the window when the time is outside it. */
  seek(t: number) {
    const now = Date.now();
    const tt = Math.max(s.retentionFrom ?? 0, Math.min(now - 1000, t));
    if (tt < s.from || tt > s.to) {
      epoch++; failed.clear();
      const w = windowAround(tt, s.spanH);
      set({ t: tt, ...w, markers: s.data ? markersIn(s.data, w.from, w.to) : [] });
    } else set({ t: tt });
    if (!s.playing) syncUrl();
    void ensureLoaded();
  },
  setSpan(spanH: number) { epoch++; failed.clear(); const w = windowAround(s.t, spanH); set({ spanH, ...w, markers: s.data ? markersIn(s.data, w.from, w.to) : [] }); void ensureLoaded(); },
  jump(dir: 1 | -1) { replay.seekClamped(s.t + dir * jumpMs(s.speed)); },
  step(dir: 1 | -1) { replay.pause(); replay.seekClamped(s.t + dir * stepMs(s.speed)); },
  /** Jump to the next / previous incident or zone event. */
  nextEvent(dir: 1 | -1) { const m = nextMarker(s.markers, s.t, dir); if (m != null) { replay.pause(); replay.seekClamped(m - 20_000 * (dir > 0 ? 1 : 0)); } },
  seekClamped(t: number) { replay.seek(Math.max(s.from, Math.min(Math.min(s.to, Date.now()), t))); },
  retry() { failed.clear(); set({ error: null }); void ensureLoaded(); },
};

/** Read ?replay=<ISO>&zone=<id> once on a map page and enter replay. */
export function replayFromUrl(): boolean {
  if (typeof window === "undefined") return false;
  const u = new URL(window.location.href);
  const r = u.searchParams.get("replay");
  if (!r) return false;
  const t = r === "1" || r === "" ? undefined : Date.parse(r);
  replay.enter({ t: t != null && Number.isFinite(t) ? t : undefined, geofenceId: u.searchParams.get("zone") });
  return true;
}

/** The replay moment and window for Ask AI ({ at, from, to } ISO), or null when the map is live. */
export function replayContext(): { at: string; from: string; to: string } | null {
  if (!s.active) return null;
  return { at: new Date(s.t).toISOString(), from: new Date(s.from).toISOString(), to: new Date(Math.min(s.to, Date.now())).toISOString() };
}

/**
 * The replay moment for Query area (ms, rounded to the second), or null when live. Settles 350 ms after the playhead stops
 * moving; while playing it follows every 5 seconds of wall time, so results stay close without a query per frame.
 */
export function useReplayMoment(): number | null {
  const [m, setM] = useState<number | null>(() => (s.active ? Math.round(s.t / 1000) * 1000 : null));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, lastPlay = 0;
    const f = () => {
      if (!s.active) { clearTimeout(timer); setM(null); return; }
      const v = Math.round(s.t / 1000) * 1000;
      if (s.playing) {
        const now = Date.now();
        if (now - lastPlay > 5000) { lastPlay = now; setM(v); }
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => setM(Math.round(s.t / 1000) * 1000), 350);
    };
    const un = sub(f);
    f();
    return () => { un(); clearTimeout(timer); };
  }, []);
  return m;
}
