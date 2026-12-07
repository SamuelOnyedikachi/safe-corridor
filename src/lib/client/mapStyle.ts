"use client";
import { useSyncExternalStore } from "react";
import { DEFAULT_MAP_STYLE, MARKERS_KEY, STYLE_KEY, normalizeMapStyle, themeFor, type MapStyle, type MarkerStyle } from "@/lib/theme";

/**
 * One map style for the whole site (live map, control room and every other map), which also sets the site theme.
 * Kept in a tiny module store so every component (and every page, across client navigation) sees the same value.
 */
type State = { style: MapStyle; markers: MarkerStyle };
const SERVER_STATE: State = { style: DEFAULT_MAP_STYLE, markers: "symbol" };
let state: State = { ...SERVER_STATE };
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function load() {
  if (typeof window === "undefined") return;
  if (!loaded) {
    loaded = true;
    try {
      const raw = localStorage.getItem(STYLE_KEY);
      const s = normalizeMapStyle(raw);
      if (s) {
        if (raw !== s) try { localStorage.setItem(STYLE_KEY, s); } catch { /* ignore */ }
        state = { ...state, style: s };
      }
      const m = localStorage.getItem(MARKERS_KEY);
      if (m === "symbol" || m === "realistic") state = { ...state, markers: m };
    } catch { /* private mode */ }
  }
  applyTheme(state.style, { animate: false });
}

export function applyTheme(style: MapStyle, opts: { animate?: boolean } = {}) {
  if (typeof document === "undefined") return;
  const t = themeFor(style), d = document.documentElement;
  if (d.dataset.theme !== t) {
    if (opts.animate !== false) d.classList.add("sc-theme-anim");
    d.dataset.theme = t; d.style.colorScheme = t;
    if (opts.animate !== false) setTimeout(() => d.classList.remove("sc-theme-anim"), 350);
  }
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", t === "dark" ? "#0B1426" : "#F3F5F9");
}

/** Read the saved style, migrate old keys, apply the matching site theme, and notify subscribers. Safe to call on mount after hydration. */
export function hydrateMapPrefs() {
  load();
  emit();
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveRemote(patch: Record<string, unknown>) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { fetch("/api/me/prefs", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) }).catch(() => {}); }, 400);
}

export function setMapStyle(style: MapStyle, opts: { remote?: boolean } = {}) {
  load();
  const next = normalizeMapStyle(style);
  if (!next) return;
  state = { ...state, style: next };
  try { localStorage.setItem(STYLE_KEY, next); } catch { /* ignore */ }
  applyTheme(next); emit();
  if (opts.remote !== false) saveRemote({ mapStyle: next });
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
const serverSnap = () => SERVER_STATE;

export function useMapPrefs() { return useSyncExternalStore(subscribe, snap, serverSnap); }

/** Single letter that toggles Day/Night on every page. T (Text) and N (Nearest landmark) are already map-tool shortcuts. */
export const THEME_TOGGLE_KEY = "s";

/** Flip Night ↔ Day using the same path as the appearance switch: persists, syncs the basemap, and saves to the account. OSM (a light theme) becomes Night. */
export function toggleDayNight() {
  load();
  setMapStyle(state.style === "dark" ? "light" : "dark");
}

export function isTypingTarget(el: EventTarget | null) {
  const t = el as HTMLElement | null;
  return !!(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable));
}

export function useMapStyle(): [MapStyle, (s: MapStyle) => void] { const s = useMapPrefs(); return [s.style, setMapStyle]; }
export function useMarkerStyle(): [MarkerStyle, (m: MarkerStyle) => void] { const s = useMapPrefs(); return [s.markers, setMarkers]; }
