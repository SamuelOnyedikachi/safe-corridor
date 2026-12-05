"use client";
/**
 * The replay media bar: a glass bar in the dock's place with rewind, play/pause, fast-forward and step buttons, a speed
 * selector, a scrubber with incident and zone-event markers, a WAT date/time picker, a replay indicator and Back to live.
 * Keyboard: Space play/pause, ←/→ step, Shift+←/→ jump, [ / ] previous / next event, Esc back to live.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarClock, FastForward, Gauge, Hexagon, LoaderCircle, Pause, Play, Radio, Rewind, RotateCcw, SkipBack, SkipForward, StepBack, StepForward, X } from "lucide-react";
import { HOUR, MIN, SPEEDS, fmtClock, fmtDay, fromWatInput, jumpMs, stepMs, toWatInput } from "@/lib/replay/core";
import { SPANS, getReplay as replayState, replay, useReplay } from "@/lib/client/replayStore";

const speedLabel = (s: number) => `${s}×`;
const speedHint = (s: number) => (s === 1 ? "real time" : s < 60 ? `${s} s per second` : s < 3600 ? `${s / 60} min per second` : `${s / 3600} h per second`);

export default function ReplayBar({ className = "" }: { className?: string }) {
  const st = useReplay();
  const [pop, setPop] = useState<null | "time" | "speed">(null);
  const short = useShort();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (e.key === " " || e.key === "k") { e.preventDefault(); replay.toggle(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); if (e.shiftKey) replay.jump(1); else replay.step(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (e.shiftKey) replay.jump(-1); else replay.step(-1); }
      else if (e.key === "l") replay.jump(1);
      else if (e.key === "j") replay.jump(-1);
      else if (e.key === "]") replay.nextEvent(1);
      else if (e.key === "[") replay.nextEvent(-1);
      else if (e.key === "Escape" && !pop) replay.exit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pop]);

  if (!st.active) return null;
  const end = Math.min(st.to, Date.now());
  const atEnd = st.t >= end - 1500;
  const loading = st.pending > 0;

  return (
    <div data-sc-avoid="dock" data-testid="replay-bar" role="region" aria-label="Map replay"
      className={`sc-glass absolute bottom-[34px] left-1/2 z-30 w-[min(900px,calc(100vw-20px))] -translate-x-1/2 rounded-2xl px-3 text-snow ring-1 ring-fg/10 ${short ? "py-1.5" : "py-2.5"} ${className}`}>
      {pop === "time" && <TimePop onClose={() => setPop(null)} t={st.t} spanH={st.spanH} retentionFrom={st.retentionFrom} />}
      {pop === "speed" && <SpeedPop onClose={() => setPop(null)} speed={st.speed} />}
      <div className={`flex items-center gap-2 ${short ? "" : "mb-2"}`}>
        {!short && <Chip zone={st.geofenceName} zoneId={st.geofenceId} />}
        <Scrubber from={st.from} to={st.to} t={st.t} loaded={st.data?.loaded ?? []} markers={st.markers} short={short} />
      </div>
      <div className="flex items-center gap-1.5">
        {short && <Chip zone={st.geofenceName} zoneId={st.geofenceId} compact />}
        <button type="button" onClick={() => setPop(pop === "time" ? null : "time")} aria-expanded={pop === "time"} data-testid="replay-time"
          className="group flex shrink-0 items-center gap-2 rounded-xl px-1.5 py-1.5 text-left hover:bg-fg/8 sm:px-2" title="Pick a date and time (WAT)">
          <CalendarClock className="h-4 w-4 shrink-0 text-amber" aria-hidden />
          <span className="min-w-0 leading-tight">
            <span className="hidden whitespace-nowrap text-[13px] font-semibold tabular sm:block" data-testid="replay-clock">{fmtClock(st.t)} <span className="text-[10.5px] font-medium text-snow/50">WAT{short ? ` · ${fmtDay(st.t)}` : ""}</span></span>
            <span className="block whitespace-nowrap text-[13px] font-semibold tabular sm:hidden">{fmtClock(st.t, false)}</span>
            {!short && <span className="block whitespace-nowrap text-[10.5px] text-snow/50">{fmtDay(st.t)}</span>}
          </span>
        </button>
        <div className="mx-auto flex items-center gap-0.5" role="group" aria-label="Playback">
          <Btn label="Previous event" onClick={() => replay.nextEvent(-1)} hideSm><SkipBack className="h-4 w-4" /></Btn>
          <Btn label={`Step back ${stepMs(st.speed) / MIN} min`} onClick={() => replay.step(-1)} hideSm><StepBack className="h-4 w-4" /></Btn>
          <Btn label={`Rewind ${Math.round(jumpMs(st.speed) / MIN)} min`} onClick={() => replay.jump(-1)} testId="replay-rew"><Rewind className="h-[18px] w-[18px]" /></Btn>
          <button type="button" onClick={() => replay.toggle()} aria-label={st.playing ? "Pause" : atEnd ? "Play from the start" : "Play"} data-testid="replay-play"
            className="mx-1 grid h-10 w-10 place-items-center rounded-full bg-mint text-abyss shadow-[0_6px_18px_-6px_rgba(61,220,151,.7)] transition hover:brightness-110 active:scale-95">
            {st.playing ? <Pause className="h-[18px] w-[18px]" fill="currentColor" /> : atEnd ? <RotateCcw className="h-[18px] w-[18px]" /> : <Play className="ml-0.5 h-[18px] w-[18px]" fill="currentColor" />}
          </button>
          <Btn label={`Fast-forward ${Math.round(jumpMs(st.speed) / MIN)} min`} onClick={() => replay.jump(1)} testId="replay-ff"><FastForward className="h-[18px] w-[18px]" /></Btn>
          <Btn label={`Step forward ${stepMs(st.speed) / MIN} min`} onClick={() => replay.step(1)} hideSm><StepForward className="h-4 w-4" /></Btn>
          <Btn label="Next event" onClick={() => replay.nextEvent(1)} hideSm><SkipForward className="h-4 w-4" /></Btn>
        </div>
        <button type="button" onClick={() => setPop(pop === "speed" ? null : "speed")} aria-expanded={pop === "speed"} aria-label={`Speed ${speedLabel(st.speed)}`} data-testid="replay-speed"
          className="flex items-center gap-1 rounded-xl px-2 py-1.5 text-[12.5px] font-semibold tabular hover:bg-fg/8" title={speedHint(st.speed)}>
          <Gauge className="h-4 w-4 text-snow/60" aria-hidden />{speedLabel(st.speed)}
        </button>
        {loading && <LoaderCircle className="h-4 w-4 animate-spin text-snow/50" aria-label="Loading" />}
        <button type="button" onClick={() => replay.exit()} data-testid="replay-live"
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-fg/8 px-2.5 py-1.5 text-[12px] font-semibold text-mint ring-1 ring-mint/30 hover:bg-mint/15" title="Back to the live map (Esc)">
          <Radio className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Back to live</span><span className="sr-only sm:hidden">Back to live</span>
        </button>
      </div>
      {(st.error || st.data?.tracks.length === 0 && !loading) && !short && (
        <p className="mt-1.5 flex items-center gap-2 px-1 text-[11px] text-snow/55" role="status">
          {st.error ? <><span className="text-amber">{st.error}</span><button type="button" className="font-semibold text-mint" onClick={() => replay.retry()}>Retry</button></> : "No recorded vehicle movement in this window. Try another time, or a longer window."}
        </p>
      )}
    </div>
  );
}

function useShort() {
  const [short, setShort] = useState(false);
  useEffect(() => {
    const f = () => setShort(window.innerHeight < 560);
    f(); window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return short;
}

function Chip({ zone, zoneId, compact }: { zone: string | null; zoneId: string | null; compact?: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span className="flex items-center gap-1.5 rounded-full bg-amber/15 px-2 py-1 text-[10.5px] font-bold uppercase tracking-wider text-amber ring-1 ring-amber/35" data-testid="replay-chip">
        <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber opacity-50" /><span className="relative inline-flex h-2 w-2 rounded-full bg-amber" /></span>
        Replay
      </span>
      {zoneId && !compact && (
        <span className="flex max-w-[180px] items-center gap-1 rounded-full bg-fg/8 py-1 pl-2 pr-1 text-[11px] text-snow/80 ring-1 ring-fg/10" title="Replay scoped to this zone and its surroundings">
          <Hexagon className="h-3.5 w-3.5 shrink-0 text-sky" aria-hidden /><span className="truncate">{zone ?? "Zone"}</span>
          <button type="button" aria-label="Show the whole map" className="rounded-full p-0.5 hover:bg-fg/10" onClick={() => { const s = replayState(); replay.enter({ t: s.t, spanH: s.spanH }); }}><X className="h-3 w-3" /></button>
        </span>
      )}
    </span>
  );
}

function Btn({ label, onClick, children, hideSm, testId }: { label: string; onClick: () => void; children: ReactNode; hideSm?: boolean; testId?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} data-testid={testId}
      className={`grid h-8 w-8 place-items-center rounded-lg text-snow/75 transition hover:bg-fg/10 hover:text-snow active:scale-95 ${hideSm ? "hidden sm:grid" : ""}`}>
      {children}
    </button>
  );
}

function Scrubber({ from, to, t, loaded, markers, short }: { from: number; to: number; t: number; loaded: [number, number][]; markers: { at: number; kind: string; tone: string; label: string; id: string }[]; short: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; at: number } | null>(null);
  const span = Math.max(1, to - from);
  const pct = (x: number) => `${Math.max(0, Math.min(100, ((x - from) / span) * 100))}%`;
  const now = Date.now();
  const atX = useCallback((clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return from + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * span;
  }, [from, span]);
  const drag = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const was = replayState().playing; if (was) replay.pause();
    replay.seekClamped(atX(e.clientX));
    const move = (ev: PointerEvent) => replay.seekClamped(atX(ev.clientX));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (was) replay.play(); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  // Hour ticks (WAT) across the window.
  const ticks = useMemo(() => {
    const out: number[] = [];
    const stepH = span > 12 * HOUR ? 3 : span > 4 * HOUR ? 1 : span > HOUR ? 0.5 : 0.25;
    const step = stepH * HOUR;
    for (let x = Math.ceil(from / step) * step; x < to; x += step) out.push(x);
    return out;
  }, [from, to, span]);
  const tone = (tn: string) => (tn === "alert" ? "bg-[#FF5A5F]" : tn === "warn" ? "bg-amber" : "bg-sky");
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {!short && <span className="hidden shrink-0 text-[10.5px] tabular text-snow/45 sm:block">{fmtClock(from, false)}</span>}
      <div ref={ref} role="slider" tabIndex={0} aria-label="Replay time" aria-valuemin={from} aria-valuemax={to} aria-valuenow={Math.round(t)} aria-valuetext={`${fmtClock(t)} WAT`} data-testid="replay-scrubber"
        onPointerDown={drag} onPointerMove={(e) => { const r = ref.current!.getBoundingClientRect(); setHover({ x: e.clientX - r.left, at: atX(e.clientX) }); }} onPointerLeave={() => setHover(null)}
        className="group relative h-7 min-w-0 flex-1 cursor-pointer touch-none select-none">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-fg/10">
          {loaded.map(([a, b], i) => <div key={i} className="absolute inset-y-0 bg-fg/15" style={{ left: pct(a), width: `calc(${pct(Math.min(b, to))} - ${pct(a)})` }} />)}
          <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-mint/40 to-mint" style={{ width: pct(t) }} />
          {to > now && <div className="absolute inset-y-0 right-0 bg-[repeating-linear-gradient(45deg,transparent_0_4px,rgba(127,127,127,.25)_4px_6px)]" style={{ left: pct(now) }} />}
        </div>
        {ticks.map((x) => <span key={x} className="pointer-events-none absolute top-[3px] h-1 w-px bg-fg/25" style={{ left: pct(x) }} />)}
        {markers.map((m) => (
          <span key={`${m.kind}:${m.id}`} title={`${fmtClock(m.at, false)} · ${m.label}`} data-marker={m.kind}
            className={`pointer-events-none absolute top-1/2 -translate-x-1/2 rounded-full ring-1 ring-[var(--sc-glass)] ${tone(m.tone)} ${m.kind === "incident" ? "h-3 w-1.5 -translate-y-1/2" : "h-1.5 w-1.5 -translate-y-[160%] opacity-80"}`}
            style={{ left: pct(m.at) }} />
        ))}
        <span className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_rgba(61,220,151,.45),0_2px_6px_rgba(0,0,0,.4)] transition-transform group-active:scale-110" style={{ left: pct(t) }} />
        {hover && (
          <span className="pointer-events-none absolute -top-7 -translate-x-1/2 whitespace-nowrap rounded-md bg-night/95 px-1.5 py-0.5 text-[10.5px] font-semibold tabular text-snow shadow ring-1 ring-line" style={{ left: hover.x }}>
            {fmtClock(hover.at, false)}
          </span>
        )}
      </div>
      {!short && <span className="hidden shrink-0 text-[10.5px] tabular text-snow/45 sm:block">{to >= now - 60_000 ? "now" : fmtClock(to, false)}</span>}
    </div>
  );
}

function Pop({ title, onClose, children, testId }: { title: string; onClose: () => void; children: ReactNode; testId?: string }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div data-testid={testId} className="sc-glass absolute bottom-[calc(100%+8px)] left-1/2 z-40 w-[min(340px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl p-3 text-snow shadow-2xl ring-1 ring-fg/10">
      <div className="mb-2 flex items-center justify-between"><p className="text-[12px] font-semibold">{title}</p><button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-snow/50 hover:bg-fg/10 hover:text-snow"><X className="h-3.5 w-3.5" /></button></div>
      {children}
    </div>
  );
}

function TimePop({ onClose, t, spanH, retentionFrom }: { onClose: () => void; t: number; spanH: number; retentionFrom: number | null }) {
  const [val, setVal] = useState(toWatInput(t));
  const now = Date.now();
  const go = (x: number | null) => { if (x == null) return; replay.pause(); replay.seek(x); onClose(); };
  const today = (h: number) => { const d = Date.parse(`${toWatInput(now).slice(0, 10)}T${String(h).padStart(2, "0")}:00:00+01:00`); return d > now ? d - 24 * HOUR : d; };
  const quick: [string, number][] = [["1 h ago", now - HOUR], ["3 h ago", now - 3 * HOUR], ["06:00", today(6)], ["10:00", today(10)], ["18:00", today(18)], ["Yesterday, same time", now - 24 * HOUR]];
  return (
    <Pop title="Replay time (WAT)" onClose={onClose} testId="replay-time-pop">
      <form onSubmit={(e) => { e.preventDefault(); go(fromWatInput(val)); }} className="flex gap-2">
        <input type="datetime-local" step={60} value={val} max={toWatInput(now)} min={retentionFrom ? toWatInput(retentionFrom) : undefined} onChange={(e) => setVal(e.target.value)} aria-label="Date and time, WAT"
          className="min-w-0 flex-1 rounded-lg bg-fg/8 px-2 py-1.5 text-[13px] text-snow ring-1 ring-fg/15 focus:outline-none focus:ring-mint/60" />
        <button type="submit" className="rounded-lg bg-mint px-3 text-[12px] font-semibold text-abyss">Go</button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">{quick.map(([l, x]) => <button key={l} type="button" onClick={() => go(x)} className="rounded-full bg-fg/8 px-2.5 py-1 text-[11px] text-snow/80 ring-1 ring-fg/10 hover:bg-fg/12">{l}</button>)}</div>
      <p className="mb-1 mt-3 text-[10.5px] font-semibold uppercase tracking-wide text-snow/40">Timeline window</p>
      <div className="flex gap-1.5">{SPANS.map((h) => <button key={h} type="button" aria-pressed={spanH === h} onClick={() => replay.setSpan(h)} className={`flex-1 rounded-lg py-1 text-[11.5px] font-semibold ring-1 ${spanH === h ? "bg-mint/15 text-mint ring-mint/45" : "bg-fg/5 text-snow/70 ring-fg/10 hover:bg-fg/10"}`}>{h} h</button>)}</div>
      <p className="mt-2 text-[10.5px] text-snow/45">Times are WAT. History follows the retention period.</p>
    </Pop>
  );
}

function SpeedPop({ onClose, speed }: { onClose: () => void; speed: number }) {
  return (
    <Pop title="Playback speed" onClose={onClose} testId="replay-speed-pop">
      <div className="grid grid-cols-3 gap-1.5">
        {SPEEDS.map((s) => (
          <button key={s} type="button" aria-pressed={speed === s} onClick={() => { replay.setSpeed(s); onClose(); }}
            className={`rounded-lg px-2 py-1.5 text-left ring-1 ${speed === s ? "bg-mint/15 ring-mint/45" : "bg-fg/5 ring-fg/10 hover:bg-fg/10"}`}>
            <span className={`block text-[13px] font-semibold tabular ${speed === s ? "text-mint" : ""}`}>{speedLabel(s)}</span>
            <span className="block text-[10px] text-snow/45">{speedHint(s)}</span>
          </button>
        ))}
      </div>
    </Pop>
  );
}
