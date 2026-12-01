/** Map settings passed to the browser. The company map key never leaves the server. */
export interface MapClientConfig {
  styleUrl: string;            // our proxy, which adds MAP_API_KEY server-side
  fallbackStyleUrl: string;    // public OSM style used if the company map is unreachable
  googleKey: string | null;    // only for staff, only when GOOGLE_MAPS_ENABLED=true
}

export const FALLBACK_STYLE = () => process.env.MAP_FALLBACK_STYLE_URL || "https://tiles.openfreemap.org/styles/liberty";

export function mapClientConfig(opts: { staff: boolean }): MapClientConfig {
  const googleOn = (process.env.GOOGLE_MAPS_ENABLED ?? "false") === "true" && !!process.env.GOOGLE_MAPS_BROWSER_KEY;
  return { styleUrl: "/api/map/style", fallbackStyleUrl: FALLBACK_STYLE(), googleKey: opts.staff && googleOn ? process.env.GOOGLE_MAPS_BROWSER_KEY! : null };
}
