"use client";
import { useEffect } from "react";
import { nativeApp, nativeSync } from "./native";

/** Fired by the My rides switches so the tracker starts or stops without a reload. */
export const MOVEMENT_EVENT = "sc:movement";
export type MovementPrefs = { location: boolean; motion: boolean; wifi?: boolean; nearby?: boolean };

const FLUSH_MS = 30_000, MIN_GAP_MS = 5_000, MAX_BUFFER = 240;
type Pt = { at: number; lat: number; lon: number; acc: number | null; speed: number | null; heading: number | null; motion: number | null };

/**
 * Opt-in background ride memory for the web app: while a Safe Corridor page is open, positions are batched and sent
 * every 30 s. Rides are detected on the server; nothing is asked of the user. Off unless location is switched on in
 * My rides. (A closed browser cannot report; the Android app covers that.)
 */
export function MovementTracker({ initial }: { initial: MovementPrefs }) {
  useEffect(() => {
    let prefs = initial, watch: number | null = null, timer: ReturnType<typeof setInterval> | null = null;
    let buf: Pt[] = [], lastAt = 0, motionSum = 0, motionSq = 0, motionN = 0;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity; if (!a || a.x == null || a.y == null || a.z == null) return;
      const m = Math.hypot(a.x, a.y, a.z); motionSum += m; motionSq += m * m; motionN++;
    };
    const variance = () => { if (motionN < 5) return null; const mean = motionSum / motionN, v = motionSq / motionN - mean * mean; motionSum = motionSq = motionN = 0; return Math.round(Math.max(0, v) * 100) / 100; };
    const flush = (beacon = false) => {
      if (!buf.length) return;
      const body = JSON.stringify({ points: buf.slice(-300), source: "web" }); buf = [];
      if (beacon && navigator.sendBeacon) { navigator.sendBeacon("/api/movement/points", new Blob([body], { type: "application/json" })); return; }
      fetch("/api/movement/points", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    };
    const start = () => {
      if (nativeApp()) { nativeSync(); return; } // the app's background service records instead
      if (watch != null || !("geolocation" in navigator)) return;
      watch = navigator.geolocation.watchPosition((p) => {
        if (p.timestamp - lastAt < MIN_GAP_MS) return;
        lastAt = p.timestamp;
        const c = p.coords;
        buf.push({ at: Math.round(p.timestamp), lat: c.latitude, lon: c.longitude, acc: c.accuracy ?? null, speed: c.speed != null && c.speed >= 0 ? Math.round(c.speed * 36) / 10 : null, heading: c.heading != null && !Number.isNaN(c.heading) ? c.heading : null, motion: prefs.motion ? variance() : null });
        if (buf.length > MAX_BUFFER) buf = buf.slice(-MAX_BUFFER);
      }, () => { /* permission denied or no fix: stay quiet */ }, { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 });
      timer = setInterval(() => flush(), FLUSH_MS);
      if (prefs.motion) window.addEventListener("devicemotion", onMotion);
    };
    const stop = () => {
      flush();
      if (watch != null) navigator.geolocation.clearWatch(watch);
      if (timer) clearInterval(timer);
      window.removeEventListener("devicemotion", onMotion);
      watch = null; timer = null;
    };
    const apply = (p: MovementPrefs) => { prefs = p; stop(); if (p.location) start(); };
    const onPrefs = (e: Event) => apply((e as CustomEvent<MovementPrefs>).detail);
    const onHide = () => { if (document.visibilityState === "hidden") flush(true); };
    apply(initial);
    window.addEventListener(MOVEMENT_EVENT, onPrefs);
    document.addEventListener("visibilitychange", onHide);
    const onLeave = () => flush(true);
    window.addEventListener("pagehide", onLeave);
    return () => { stop(); window.removeEventListener(MOVEMENT_EVENT, onPrefs); document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", onLeave); };
  }, [initial.location, initial.motion]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
