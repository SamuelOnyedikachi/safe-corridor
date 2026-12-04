"use client";
import { useSyncExternalStore } from "react";
import { DEFAULT_MAP_STYLE, MARKERS_KEY, STYLE_KEY, isMapStyle, themeFor, type MapStyle, type MarkerStyle } from "@/lib/theme";

/**
 * One map style for the whole site (live map, control room and every other map), which also sets the site theme.
 * Kept in a tiny module store so every component (and every page, across client navigation) sees the same value.
 */
type State = { style: MapStyle; markers: MarkerStyle };
let state: State = { style: DEFAULT_MAP_STYLE, markers: "symbol" };
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const s = localStorage.getItem(STYLE_KEY); if (isMapStyle(s)) state = { ...state, style: s };
    const m = localStorage.getItem(MARKERS_KEY); if (m === "symbol" || m === "realistic") state = { ...state, markers: m };
  } catch { /* private mode */ }
}

export function applyTheme(style: MapStyle) {
  if (typeof document === "undefined") return;
  const t = themeFor(style), d = document.documentElement;
  if (d.dataset.theme !== t) {
    d.classList.add("sc-theme-anim");
    d.dataset.theme = t; d.style.colorScheme = t;
    setTimeout(() => d.classList.remove("sc-theme-anim"), 350);
  }
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", t === "dark" ? "#0B1426" : "#F3F5F9");
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveRemote(patch: Record<string, unknown>) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { fetch("/api/me/prefs", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) }).catch(() => {}); }, 400);
}

export function setMapStyle(style: MapStyle, opts: { remote?: boolean } = {}) {
  load();
  if (!isMapStyle(style)) return;
  state = { ...state, style };
  try { localStorage.setItem(STYLE_KEY, style); } catch { /* ignore */ }
  applyTheme(style); emit();
  if (opts.remote !== false) saveRemote({ mapStyle: style });
}
export function setMarkers(markers: MarkerStyle, opts: { remote?: boolean } = {}) {
  load();
  state = { ...state, markers };
  try { localStorage.setItem(MARKERS_KEY, markers); } catch { /* ignore */ }
  emit();
  if (opts.remote !== false) saveRemote({ markers });
}

const subscribe = (f: () => void) => { load(); subs.add(f); return () => { subs.delete(f); }; };
const snap = () => { load(); return state; };
const serverSnap = () => state;

export function useMapPrefs() { return useSyncExternalStore(subscribe, snap, serverSnap); }
export function useMapStyle(): [MapStyle, (s: MapStyle) => void] { const s = useMapPrefs(); return [s.style, setMapStyle]; }
export function useMarkerStyle(): [MarkerStyle, (m: MarkerStyle) => void] { const s = useMapPrefs(); return [s.markers, setMarkers]; }
