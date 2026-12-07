/**
 * Shared map hover: a short delay, no card on touch, and builders that never include phone or NIN.
 * Layers register on a per-map host so LiveHome, MapView and the toolkit share one card.
 */
import type { Map as MlMap, MapGeoJSONFeature, MapLayerMouseEvent } from "maplibre-gl";
import { LANDMARK_ICON, LANDMARK_KINDS, isLandmarkKind } from "@/lib/landmarkKinds";
import { fmtDist } from "@/lib/mapTools";

export const HOVER_SHOW_MS = 200;
export const HOVER_HIDE_MS = 80;

export type HoverIcon = { color: string; path: string };
export interface HoverCardModel { key: string; kicker?: string; title: string; rows: string[]; icon?: HoverIcon }
export interface HoverTip { model: HoverCardModel; x: number; y: number }
export type HoverResolve = (feat: MapGeoJSONFeature, layer: string, ev: MapLayerMouseEvent) => HoverCardModel | null;

const SECRET_KEY = /phone|nin|nok|password|token|secret|email/i;

/** Drop values whose key looks like a phone, NIN or other secret. Empty strings are dropped too. */
export function safeHoverText(key: string, value: unknown): string | null {
  if (SECRET_KEY.test(key)) return null;
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
}

export function isTouchPointer(ev: MapLayerMouseEvent): boolean {
  const o = ev.originalEvent as PointerEvent & TouchEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } };
  if (o?.pointerType === "touch") return true;
  if (o?.pointerType === "mouse" || o?.pointerType === "pen") return false;
  if (typeof o?.touches === "object" && o.touches.length > 0) return true;
  if (o?.sourceCapabilities?.firesTouchEvents) return true;
  return false;
}

export function prettyStatus(raw?: string | null): string | undefined {
  if (!raw) return;
  const map: Record<string, string> = {
    on_route: "On route", departed: "On the road", boarding: "Boarding", delayed: "Delayed", arrived: "Arrived",
    ok: "Normal", warn: "Warning", alert: "Alarm", stale: "No signal",
  };
  return map[raw] ?? raw.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function formatPing(iso?: string | null, ageSec?: number | null, now = Date.now()): string | undefined {
  let sec: number | null = null;
  if (ageSec != null && Number.isFinite(ageSec)) sec = Math.max(0, Math.round(ageSec));
  else if (iso) {
    const t = new Date(iso).getTime();
    if (Number.isFinite(t)) sec = Math.max(0, Math.round((now - t) / 1000));
  }
  if (sec == null) return;
  const when = sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 3600)} h ago`;
  return `Last ping ${when}`;
}

export function formatWhen(iso?: string | null): string | undefined {
  if (!iso) return;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return;
  return new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
}

const rowsOf = (...xs: Array<string | null | undefined>) => xs.filter((x): x is string => !!x && !!String(x).trim());

export function hoverVehicle(v: {
  id: string; plate?: string | null; code?: string | null; operator?: string | null;
  origin?: string | null; destination?: string | null; route?: string | null;
  status?: string | null; state?: string | null; speedKph?: number | null;
  lastFixAt?: string | null; ageSec?: number | null; private?: boolean; kind?: string | null;
}): HoverCardModel {
  const priv = !!v.private;
  const ambulance = (v.kind ?? "").toLowerCase() === "ambulance";
  const kicker = priv ? "Private trip" : ambulance ? "Ambulance" : "Vehicle";
  const plate = safeHoverText("plate", v.plate);
  const code = safeHoverText("code", v.code);
  const title = priv ? (plate && plate !== "Private car" ? plate : "Private trip") : (plate || code || "Vehicle");
  const route = v.route || (v.origin && v.destination ? `${v.origin} → ${v.destination}` : v.origin || v.destination);
  const st = prettyStatus(v.status || v.state);
  const sp = v.speedKph != null && Number.isFinite(v.speedKph) ? `${Math.round(v.speedKph)} km/h` : null;
  return {
    key: `veh:${v.id}`, kicker, title,
    rows: rowsOf(
      !priv && code && code !== title ? code : null,
      safeHoverText("operator", v.operator),
      safeHoverText("route", route),
      st && sp ? `${st} · ${sp}` : st || sp,
      formatPing(v.lastFixAt, v.ageSec),
    ),
  };
}

export function hoverLandmark(l: { id: string; name: string; kind?: string | null; state?: string | null; lga?: string | null; distanceM?: number | null }): HoverCardModel {
  const kind = isLandmarkKind(l.kind) ? l.kind : "other";
  const ic = LANDMARK_ICON[kind];
  return {
    key: `lm:${l.id}`, kicker: "Landmark", title: l.name || "Landmark",
    rows: rowsOf(LANDMARK_KINDS[kind], [l.lga, l.state].filter(Boolean).join(" · ") || null, l.distanceM != null ? fmtDist(l.distanceM) : null),
    icon: { color: ic.color, path: ic.path },
  };
}

export function hoverIncident(i: { id: string; title?: string | null; severity?: string | null; at?: string | null; plate?: string | null; operator?: string | null }): HoverCardModel {
  return {
    key: `inc:${i.id}`, kicker: "Incident", title: i.title || "Incident",
    rows: rowsOf(i.severity ? `${prettyStatus(i.severity)} severity` : null, formatWhen(i.at), [safeHoverText("plate", i.plate), safeHoverText("operator", i.operator)].filter(Boolean).join(" · ") || null),
  };
}

export function hoverPark(id: string, name: string, sub?: string | null): HoverCardModel {
  return { key: `park:${id}`, kicker: "Motor park", title: name || "Motor park", rows: rowsOf(sub) };
}

export function hoverAmbulance(id: string, name: string, status?: string | null, sub?: string | null): HoverCardModel {
  const st = status ? prettyStatus(status) : null;
  return { key: `amb:${id}`, kicker: "Ambulance", title: name || "Ambulance", rows: rowsOf(st, sub) };
}

export function hoverAdvisory(a: { id: string; title?: string | null; kind?: string | null; severity?: string | null; area?: string | null; until?: string | null }): HoverCardModel {
  const kind = (a.kind ?? "").replace(/_/g, " ");
  return {
    key: `adv:${a.id}`, kicker: "Advisory", title: a.title || kind || "Advisory",
    rows: rowsOf(kind && kind !== (a.title ?? "").toLowerCase() ? prettyStatus(a.kind) : null, a.severity ? `${prettyStatus(a.severity)} severity` : null, a.area, a.until ? `Until ${formatWhen(a.until)}` : null),
  };
}

export function hoverGeofence(z: { id: string; title?: string | null; kind?: string | null; severity?: string | null; area?: string | null; inside?: number | null }): HoverCardModel {
  return {
    key: `gf:${z.id}`, kicker: "Geofence", title: z.title || "Zone",
    rows: rowsOf(z.kind ?? null, z.severity ? `${prettyStatus(z.severity)} severity` : null, z.area, z.inside ? `${z.inside} vehicle${z.inside === 1 ? "" : "s"} inside now` : null),
  };
}

export function hoverCorridor(id: string, name: string, severity?: string | null): HoverCardModel {
  return { key: `cor:${id}`, kicker: "Risk corridor", title: name || "Corridor", rows: rowsOf(severity ? `${prettyStatus(severity)} severity` : null) };
}

export function hoverRoute(id: string, title: string, sub?: string | null): HoverCardModel {
  return { key: `rte:${id}`, kicker: "Route", title: title || "Route", rows: rowsOf(sub) };
}

export function hoverMeasure(id: string, kind: string, label?: string | null): HoverCardModel {
  const area = kind === "area";
  return { key: `ms:${id}`, kicker: area ? "Measured area" : "Measured distance", title: label || (area ? "Area" : "Distance"), rows: [] };
}

const TOOL_NAME: Record<string, string> = { line: "Line", polygon: "Area", circle: "Circle", freehand: "Freehand", text: "Label", marker: "Marker" };
const MARKER_NAME: Record<string, string> = { pin: "Pin", fence: "Fence", barricade: "Barricade" };

export function hoverDrawing(p: { id?: string; tool?: string | null; text?: string | null; marker?: string | null; radiusM?: number | null }): HoverCardModel {
  const tool = p.tool || "shape";
  const kicker = "Drawing";
  const title = p.text || (p.marker ? (MARKER_NAME[p.marker] ?? "Marker") : (TOOL_NAME[tool] ?? "Shape"));
  const rows = rowsOf(
    p.text && TOOL_NAME[tool] ? TOOL_NAME[tool] : null,
    p.radiusM != null && Number(p.radiusM) > 0 ? `Radius ${fmtDist(Number(p.radiusM))}` : null,
  );
  return { key: `dr:${p.id ?? title}`, kicker, title, rows };
}

const ITEM_KICKER: Record<string, string> = {
  trip: "Vehicle", driver: "Driver", passenger: "Passenger", incident: "Incident", alert: "Alert",
  private: "Private trip", ambulance: "Ambulance", park: "Motor park", departure: "Departure",
  advisory: "Advisory", landmark: "Landmark",
};

export function hoverQueryItem(p: { id?: string; type?: string | null; label?: string | null; title?: string | null; sub?: string | null; distanceM?: number | null; lmKind?: string | null; severity?: string | null }): HoverCardModel {
  if (p.type === "landmark" || p.lmKind) {
    return hoverLandmark({ id: String(p.id ?? p.label), name: p.title || p.label || "Landmark", kind: p.lmKind, distanceM: p.distanceM ?? undefined });
  }
  if (p.type === "incident" || p.type === "alert") {
    return hoverIncident({ id: String(p.id ?? p.label), title: p.title || p.label, severity: p.severity, at: undefined });
  }
  const kicker = ITEM_KICKER[p.type ?? ""] ?? "On the map";
  return {
    key: `qi:${p.type ?? "item"}:${p.id ?? p.label}`, kicker,
    title: p.title || p.label || kicker,
    rows: rowsOf(p.sub, p.distanceM != null ? fmtDist(p.distanceM) : null),
  };
}

export function hoverGeneric(key: string, kicker: string, title: string, rows: string[] = []): HoverCardModel {
  return { key, kicker, title, rows: rowsOf(...rows) };
}

/** Interactive layers — chrome (edit handles, the heading chevron) is omitted. */
export const LIVE_HOVER_LAYERS = [
  "sc-adv-fill", "sc-adv-line", "sc-adv-road", "sc-adv-icon",
  "sc-gf-fill", "sc-gf-line", "sc-gf-icon",
  "sc-routes", "sc-sel-todo", "sc-sel-done-glow", "sc-sel-done",
  "sc-parks", "sc-parks-label",
  "sc-veh-sel", "sc-veh", "sc-veh-label", "sc-veh-clusters", "sc-veh-cluster-label", "sc-veh-leaders",
  "sc-amb", "sc-amb-label",
  "sc-me",
] as const;

export const MAPVIEW_HOVER_LAYERS = [
  "sc-corridor-fill", "sc-corridor-line", "sc-corridor-label",
  "sc-shape-fill", "sc-shape-line", "sc-shape-pt",
  "sc-route-band", "sc-route-line",
  "sc-lines", "sc-lines-dash",
  "sc-draft-line", "sc-draft-pt",
  "sc-points", "sc-point-labels", "sc-park-bldg", "sc-pt-icons", "sc-pt-amb", "sc-lm", "sc-lm-sel",
  "sc-vehicles", "sc-vehicle-labels", "sc-vehicles-clusters", "sc-vehicles-cluster-label", "sc-vehicles-leaders",
] as const;

export const TOOLKIT_HOVER_LAYERS = [
  "tk-fill", "tk-line", "tk-pin", "tk-marker", "tk-text",
  "tk-draft-line", "tk-draft-pt",
  "tk-measure-fill", "tk-measure-casing", "tk-measure-line", "tk-measure-dist-hit", "tk-measure-dist", "tk-measure-pt", "tk-measure-label",
] as const;

export const QUERY_HOVER_LAYERS = ["tk-qarea-fill", "tk-qarea-buffer", "tk-qarea-line", "tk-q-hl", "tk-qitems-lm", "tk-qitems-lm-sel"] as const;
export const NEAREST_HOVER_LAYERS = ["tk-near-link", "tk-near-lm", "tk-near-lm-sel", "tk-near-focus"] as const;


function pstr(p: Record<string, unknown>, k: string): string | undefined { return p[k] != null && String(p[k]).trim() ? String(p[k]) : undefined; }
function pnum(p: Record<string, unknown>, k: string): number | undefined { const n = Number(p[k]); return Number.isFinite(n) ? n : undefined; }
const propsOf = (feat: MapGeoJSONFeature) => (feat.properties ?? {}) as Record<string, unknown>;

export function resolveMapViewFeature(feat: MapGeoJSONFeature, layer: string): HoverCardModel | null {
  const p = propsOf(feat);
  if (layer === "sc-vehicles-clusters" || layer === "sc-vehicles-cluster-label") {
    const n = Number(p.count);
    const worst = pstr(p, "worst");
    return hoverGeneric(pstr(p, "id") ?? "cluster", "Vehicles", `${Number.isFinite(n) ? n : "Several"} in this area`, [worst && worst !== "ok" ? `Includes a ${worst} vehicle` : "Click to zoom in"]);
  }
  if (layer === "sc-vehicles" || layer === "sc-vehicle-labels") {
    return hoverVehicle({
      id: pstr(p, "id") ?? "v", plate: pstr(p, "plate") ?? pstr(p, "label"), code: pstr(p, "code"),
      operator: pstr(p, "operator"), route: pstr(p, "route"), origin: pstr(p, "origin"), destination: pstr(p, "destination"),
      status: pstr(p, "status"), state: pstr(p, "state"), speedKph: pnum(p, "speedKph"), lastFixAt: pstr(p, "lastFixAt"),
      private: p.private === 1 || p.private === true || p.private === "1", kind: pstr(p, "kind"),
    });
  }
  if (layer === "sc-lm" || layer === "sc-lm-sel" || ((layer === "sc-points" || layer === "sc-point-labels") && pstr(p, "kind") === "landmark")) {
    return hoverLandmark({ id: pstr(p, "id") ?? "lm", name: pstr(p, "label") ?? "Landmark", kind: pstr(p, "lmKind"), state: pstr(p, "state"), lga: pstr(p, "lga"), distanceM: pnum(p, "distanceM") });
  }
  if (layer === "sc-points" || layer === "sc-point-labels" || layer === "sc-park-bldg" || layer === "sc-pt-icons" || layer === "sc-pt-amb") {
    const kind = pstr(p, "kind");
    if (kind === "incident" || kind === "alert") return hoverIncident({ id: pstr(p, "id") ?? "i", title: pstr(p, "label"), severity: pstr(p, "severity"), at: pstr(p, "at") ?? pstr(p, "createdAt"), plate: pstr(p, "plate"), operator: pstr(p, "operator") });
    if (kind === "park") return hoverPark(pstr(p, "id") ?? "p", pstr(p, "label") ?? "Motor park");
    if (kind === "ambulance") return hoverAmbulance(pstr(p, "id") ?? "amb", pstr(p, "label") ?? "Ambulance", pstr(p, "status"), pstr(p, "sub"));
    if (kind === "advisory") return hoverAdvisory({ id: pstr(p, "id") ?? "a", title: pstr(p, "label") ?? pstr(p, "title"), kind: pstr(p, "advKind") ?? pstr(p, "kind"), severity: pstr(p, "severity"), area: pstr(p, "area"), until: pstr(p, "until") });
    if (kind === "nearby") return hoverGeneric(`nb:${pstr(p, "id")}`, "Nearby vehicle", pstr(p, "label") ?? "Vehicle");
    if (kind === "me") return hoverGeneric(`me:${pstr(p, "id")}`, "You", pstr(p, "label") ?? "Your location");
    if (kind === "replay") return hoverGeneric(`rp:${pstr(p, "id")}`, "Replay", pstr(p, "label") ?? "Vehicle");
    return hoverGeneric(`pt:${pstr(p, "id")}`, "On the map", pstr(p, "label") ?? "Point");
  }
  if (layer.startsWith("sc-corridor")) return hoverCorridor(pstr(p, "id") ?? "c", pstr(p, "name") ?? "Corridor", pstr(p, "severity"));
  if (layer.startsWith("sc-shape") && (p.zone === 1 || p.zone === "1" || p.zone === true)) return hoverGeofence({ id: pstr(p, "id") ?? "z", title: pstr(p, "title"), kind: pstr(p, "kind"), severity: pstr(p, "severity"), area: pstr(p, "area") });
  if (layer.startsWith("sc-shape")) return hoverAdvisory({ id: pstr(p, "id") ?? "a", title: pstr(p, "title") ?? pstr(p, "name"), kind: pstr(p, "kind"), severity: pstr(p, "severity"), area: pstr(p, "area"), until: pstr(p, "until") ?? pstr(p, "expiresAt") });
  if (layer.startsWith("sc-route")) return hoverRoute(pstr(p, "id") ?? "r", pstr(p, "title") ?? "Route");
  if (layer === "sc-lines" || layer === "sc-lines-dash") return hoverGeneric(`ln:${pstr(p, "id")}`, pstr(p, "kicker") ?? "Trail", pstr(p, "title") ?? pstr(p, "label") ?? "Path");
  if (layer.startsWith("sc-draft")) return hoverGeneric("draft", "Drawing", "Drawing");
  return null;
}

export function resolveToolkitFeature(feat: MapGeoJSONFeature, layer: string): HoverCardModel | null {
  const p = propsOf(feat);
  if (layer.startsWith("tk-measure")) return hoverMeasure(pstr(p, "id") ?? "m", pstr(p, "kind") ?? "line", pstr(p, "label"));
  if (layer.startsWith("tk-draft")) return hoverGeneric("tk-draft", "Drawing", "Drawing");
  return hoverDrawing({ id: pstr(p, "id"), tool: pstr(p, "tool"), text: pstr(p, "text"), marker: pstr(p, "marker"), radiusM: pnum(p, "radiusM") });
}

export function resolveQueryFeature(feat: MapGeoJSONFeature, layer: string): HoverCardModel | null {
  const p = propsOf(feat);
  if (layer.startsWith("tk-qarea")) return hoverGeneric("qarea", "Query area", pstr(p, "label") ?? "Query area");
  return hoverQueryItem({
    id: pstr(p, "id"), type: pstr(p, "type"), label: pstr(p, "label"), title: pstr(p, "title") ?? pstr(p, "label"),
    sub: pstr(p, "sub"), distanceM: pnum(p, "distanceM"), lmKind: pstr(p, "lmKind"), severity: pstr(p, "severity"),
  });
}

export function resolveNearestFeature(feat: MapGeoJSONFeature, layer: string, focusLabel?: string | null): HoverCardModel | null {
  const p = propsOf(feat);
  if (layer === "tk-near-focus") return hoverGeneric("near-focus", "Reference point", focusLabel || pstr(p, "label") || "Chosen point");
  if (layer === "tk-near-link") return hoverGeneric("near-link", "Straight-line path", "To the selected landmark");
  return hoverLandmark({
    id: pstr(p, "id") ?? "lm", name: pstr(p, "label") ?? "Landmark", kind: pstr(p, "lmKind"),
    state: pstr(p, "state"), lga: pstr(p, "lga"), distanceM: pnum(p, "distanceM"),
  });
}

export function bindLayerHover(map: MlMap, layers: string[], resolve: HoverResolve, onChange: (tip: HoverTip | null) => void): () => void {
  let showT: ReturnType<typeof setTimeout> | undefined;
  let hideT: ReturnType<typeof setTimeout> | undefined;
  let shown: string | null = null;

  const clear = () => { clearTimeout(showT); clearTimeout(hideT); };
  const hide = () => { clear(); shown = null; onChange(null); };
  const leave = () => { clearTimeout(showT); hideT = setTimeout(hide, HOVER_HIDE_MS); };

  const consider = (e: MapLayerMouseEvent, layer: string) => {
    if (isTouchPointer(e)) return;
    const feat = e.features?.[0];
    if (!feat) return;
    const model = resolve(feat, layer, e);
    if (!model) return;
    const next: HoverTip = { model, x: e.point.x, y: e.point.y };
    clearTimeout(hideT);
    if (shown === model.key) { onChange(next); return; }
    clearTimeout(showT);
    const wait = shown ? 80 : HOVER_SHOW_MS;
    showT = setTimeout(() => { shown = model.key; onChange(next); }, wait);
  };

  const enter = (e: MapLayerMouseEvent) => { if (!isTouchPointer(e)) map.getCanvas().style.cursor = "pointer"; };
  const leaveLayer = () => { map.getCanvas().style.cursor = ""; leave(); };
  const handlers = new Map<string, { enter: typeof enter; move: (e: MapLayerMouseEvent) => void; leave: typeof leaveLayer }>();

  for (const id of layers) {
    if (!map.getLayer(id)) continue;
    const move = (e: MapLayerMouseEvent) => consider(e, id);
    handlers.set(id, { enter, move, leave: leaveLayer });
    map.on("mouseenter", id, enter);
    map.on("mousemove", id, move);
    map.on("mouseleave", id, leaveLayer);
  }
  const onMoveStart = () => hide();
  map.on("dragstart", onMoveStart);
  map.on("zoomstart", onMoveStart);

  return () => {
    clear();
    onChange(null);
    map.off("dragstart", onMoveStart);
    map.off("zoomstart", onMoveStart);
    for (const [id, h] of handlers) {
      map.off("mouseenter", id, h.enter);
      map.off("mousemove", id, h.move);
      map.off("mouseleave", id, h.leave);
    }
  };
}

type Host = { sink: (tip: HoverTip | null) => void; sources: Map<string, { layers: readonly string[]; resolve: HoverResolve }>; unbind: (() => void) | null };
const hosts = new WeakMap<MlMap, Host>();

function flush(map: MlMap) {
  const h = hosts.get(map); if (!h) return;
  h.unbind?.();
  h.unbind = null;
  const layers = [...new Set([...h.sources.values()].flatMap((s) => [...s.layers]))].filter((id) => map.getLayer(id));
  if (!layers.length) return;
  const resolve: HoverResolve = (feat, layer, ev) => {
    for (const s of h.sources.values()) if (s.layers.includes(layer)) return s.resolve(feat, layer, ev);
    return null;
  };
  h.unbind = bindLayerHover(map, layers, resolve, (tip) => h.sink(tip));
}

/** The map owner calls this so one card can show tips from every registered source. */
export function attachHoverSink(map: MlMap, sink: (tip: HoverTip | null) => void): () => void {
  const prev = hosts.get(map);
  const host: Host = prev ?? { sink, sources: new Map(), unbind: null };
  host.sink = sink;
  hosts.set(map, host);
  flush(map);
  return () => {
    const cur = hosts.get(map);
    if (!cur || cur.sink !== sink) return;
    cur.unbind?.();
    hosts.delete(map);
    sink(null);
  };
}

export function registerHoverSource(map: MlMap, key: string, layers: readonly string[], resolve: HoverResolve): () => void {
  let host = hosts.get(map);
  if (!host) { host = { sink: () => {}, sources: new Map(), unbind: null }; hosts.set(map, host); }
  host.sources.set(key, { layers, resolve });
  flush(map);
  return () => {
    const cur = hosts.get(map);
    if (!cur) return;
    cur.sources.delete(key);
    flush(map);
  };
}

