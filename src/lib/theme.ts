/**
 * Site theme follows the map style: Night = dark site, Day = light site, OSM (public tiles) = light site.
 * There is no separate light/dark switch. The choice is remembered in localStorage (every visitor) and on the
 * user record (signed-in users, users.prefs), and applied before first paint by THEME_BOOT_SCRIPT, so there is no flash.
 * Shared by server and client code: no database or browser APIs here.
 */
export type MapStyle = "dark" | "light" | "osm";
export type SiteTheme = "dark" | "light";
export type MarkerStyle = "symbol" | "realistic";

export const MAP_STYLES: readonly MapStyle[] = ["dark", "light", "osm"] as const;
export const DEFAULT_MAP_STYLE: MapStyle = "dark";
export const STYLE_KEY = "sc.mapStyle";
export const MARKERS_KEY = "sc.markers";
export const SOUND_KEY = "sc.msgSound";

export const isMapStyle = (x: unknown): x is MapStyle => x === "dark" || x === "light" || x === "osm";
export const themeFor = (style: MapStyle): SiteTheme => (style === "dark" ? "dark" : "light");
/** MapLibre style variant for our own tiles (OSM uses the public fallback style instead). */
export const variantFor = (style: MapStyle): "dark" | "light" => (style === "dark" ? "dark" : "light");

export interface UserPrefs { mapStyle?: MapStyle; markers?: MarkerStyle; sound?: boolean; /** Rows per page on every list (1–500). */ pageSize?: number }

/** Parses a prefs object from the database or a request body. Unknown keys and bad values are dropped. */
export function parsePrefs(raw: unknown): UserPrefs {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: UserPrefs = {};
  if (isMapStyle(o.mapStyle)) out.mapStyle = o.mapStyle;
  if (o.markers === "symbol" || o.markers === "realistic") out.markers = o.markers;
  if (typeof o.sound === "boolean") out.sound = o.sound;
  const ps = Number(o.pageSize);
  if (Number.isInteger(ps) && ps >= 1 && ps <= 500) out.pageSize = ps;
  return out;
}
/** Merges a validated patch into stored prefs (used by PATCH /api/me/prefs). */
export const mergePrefs = (stored: unknown, patch: unknown): UserPrefs => ({ ...parsePrefs(stored), ...parsePrefs(patch) });

/** Inline <head> script: reads the saved map style and sets <html data-theme> before the first paint. */
export const THEME_BOOT_SCRIPT = `(function(){try{var s=localStorage.getItem(${JSON.stringify(STYLE_KEY)});var t=s==="light"||s==="osm"?"light":"dark";var d=document.documentElement;d.dataset.theme=t;d.style.colorScheme=t;}catch(e){}})();`;
