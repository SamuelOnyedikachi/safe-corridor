import { haversineM, pathLengthM, polygonAreaM2, simplify, type LngLat } from "./geo";

/**
 * Pure model behind the map toolkit (drawing, editing, history, measuring, GeoJSON import/export).
 * Kept free of MapLibre so it can be unit-tested and reused with any map library.
 */
export type ToolKind = "line" | "polygon" | "circle" | "freehand" | "text" | "marker";
export type MarkerKind = "pin" | "fence" | "barricade";
export interface TFeature { id: string; kind: ToolKind; coords: LngLat[]; color: string; text?: string; marker?: MarkerKind }

export const PALETTE = ["#FF5A5F", "#F59E3B", "#F5B841", "#3DDC97", "#4EA8FF", "#A78BFA", "#E8EEF6"] as const;
let seq = 0;
export const newId = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;
const r6 = (p: LngLat): LngLat => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];

/* ---------- Circles: stored as [centre, a point on the edge]; exported as a 64-point polygon with centre and radius ---------- */
const R_EARTH = 6_371_008.8;
export const circleRadius = (f: Pick<TFeature, "coords">) => (f.coords.length >= 2 ? haversineM(f.coords[0]!, f.coords[1]!) : 0);
/** Point at `distM` metres from `c` on bearing `deg` (great circle). */
export function destination(c: LngLat, distM: number, deg: number): LngLat {
  const d = distM / R_EARTH, b = (deg * Math.PI) / 180, la = (c[1] * Math.PI) / 180, lo = (c[0] * Math.PI) / 180;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [((lo2 * 180) / Math.PI + 540) % 360 - 180, (la2 * 180) / Math.PI];
}
export function circleRing(center: LngLat, radiusM: number, steps = 64): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 0; i < steps; i++) out.push(r6(destination(center, radiusM, (360 * i) / steps)));
  return out;
}
/** Moving the centre handle moves the whole circle; moving the edge handle changes the radius. */
export function moveCircle(f: TFeature, index: number, to: LngLat): TFeature {
  if (index !== 0 || f.coords.length < 2) return { ...f, coords: f.coords.map((p, i) => (i === index ? r6(to) : p)) };
  const dx = to[0] - f.coords[0]![0], dy = to[1] - f.coords[0]![1];
  return { ...f, coords: [r6(to), r6([f.coords[1]![0] + dx, f.coords[1]![1] + dy])] };
}

export function toGeoJSON(fs: TFeature[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: fs.flatMap((f): GeoJSON.Feature[] => {
      const props = { id: f.id, tool: f.kind, color: f.color, ...(f.text ? { text: f.text } : {}), ...(f.marker ? { marker: f.marker } : {}) };
      if (f.kind === "text" || f.kind === "marker") return f.coords[0] ? [{ type: "Feature", geometry: { type: "Point", coordinates: f.coords[0] }, properties: props }] : [];
      if (f.kind === "circle") {
        const r = circleRadius(f);
        if (!(r > 0)) return [];
        const ring = circleRing(f.coords[0]!, r);
        return [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...ring, ring[0]!]] }, properties: { ...props, center: f.coords[0], radiusM: Math.round(r * 10) / 10 } }];
      }
      if (f.kind === "polygon") return f.coords.length >= 3 ? [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...f.coords, f.coords[0]]] }, properties: props }] : [];
      return f.coords.length >= 2 ? [{ type: "Feature", geometry: { type: "LineString", coordinates: f.coords }, properties: props }] : [];
    }),
  };
}

const isPt = (p: unknown): p is LngLat => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
/** Reads any GeoJSON (Feature, FeatureCollection, bare geometry, Multi* types). Holes are dropped; unknown geometry is skipped. */
export function fromGeoJSON(input: unknown, defaultColor: string = PALETTE[0]): { features: TFeature[]; skipped: number } {
  const out: TFeature[] = []; let skipped = 0;
  const visit = (g: { type?: string; coordinates?: unknown; geometries?: unknown[] } | null | undefined, pr: Record<string, unknown>) => {
    if (!g) { skipped++; return; }
    const color = typeof pr.color === "string" && /^#[0-9a-fA-F]{6}$/.test(pr.color) ? pr.color : typeof pr.stroke === "string" && /^#[0-9a-fA-F]{6}$/.test(pr.stroke) ? pr.stroke : defaultColor;
    const text = typeof pr.text === "string" ? pr.text : typeof pr.name === "string" ? pr.name : undefined;
    const c = g.coordinates as unknown;
    switch (g.type) {
      case "Point": if (isPt(c)) { const marker = (["pin", "fence", "barricade"] as const).find((m) => m === pr.marker); out.push(pr.tool === "text" || (!marker && text && pr.tool !== "marker") ? { id: newId(), kind: "text", coords: [r6(c)], color, text: (text ?? "Note").slice(0, 80) } : { id: newId(), kind: "marker", coords: [r6(c)], color, marker: marker ?? "pin", text }); } else skipped++; break;
      case "MultiPoint": (c as unknown[]).forEach((p) => visit({ type: "Point", coordinates: p }, pr)); break;
      case "LineString": if (Array.isArray(c) && c.length >= 2 && c.every(isPt)) out.push({ id: newId(), kind: pr.tool === "freehand" ? "freehand" : "line", coords: (c as LngLat[]).map(r6), color, text }); else skipped++; break;
      case "MultiLineString": (c as unknown[]).forEach((l) => visit({ type: "LineString", coordinates: l }, pr)); break;
      case "Polygon": {
        // A circle we exported (tool: circle, centre and radius) comes back as an editable circle.
        const cen = pr.center, rad = Number(pr.radiusM);
        if (pr.tool === "circle" && isPt(cen) && rad > 0 && rad < 2_000_000) { const cc = r6(cen as LngLat); out.push({ id: newId(), kind: "circle", coords: [cc, r6(destination(cc, rad, 90))], color, text }); break; }
        const ring = Array.isArray(c) ? (c[0] as unknown[]) : null;
        if (ring && ring.length >= 4 && ring.every(isPt)) { const pts = (ring as LngLat[]).map(r6); if (pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1]) pts.pop(); out.push({ id: newId(), kind: "polygon", coords: pts, color, text }); } else skipped++;
        break;
      }
      case "MultiPolygon": (c as unknown[]).forEach((p) => visit({ type: "Polygon", coordinates: p }, pr)); break;
      case "GeometryCollection": (g.geometries ?? []).forEach((x) => visit(x as typeof g, pr)); break;
      default: skipped++;
    }
  };
  const root = input as { type?: string; features?: unknown[]; geometry?: unknown; properties?: Record<string, unknown> };
  if (root?.type === "FeatureCollection" && Array.isArray(root.features)) for (const f of root.features) { const ff = f as typeof root; visit(ff?.geometry as never, ff?.properties ?? {}); }
  else if (root?.type === "Feature") visit(root.geometry as never, root.properties ?? {});
  else visit(root as never, {});
  return { features: out.slice(0, 500), skipped: skipped + Math.max(0, out.length - 500) };
}

/** Undo/redo history of whole snapshots (drawings are small, so snapshots are simpler and safer than diffs). */
export interface History { past: TFeature[][]; present: TFeature[]; future: TFeature[][] }
export const history = (present: TFeature[] = []): History => ({ past: [], present, future: [] });
export function commit(h: History, next: TFeature[], limit = 100): History { return { past: [...h.past, h.present].slice(-limit), present: next, future: [] }; }
export function undo(h: History): History { return h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h; }
export function redo(h: History): History { return h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h; }

export const measureLine = (pts: LngLat[]) => pathLengthM(pts);
export const measureArea = (pts: LngLat[]) => (pts.length >= 3 ? polygonAreaM2(pts) : 0);
export const perimeter = (pts: LngLat[]) => (pts.length >= 2 ? pathLengthM([...pts, pts[0]]) : 0);

/** Freehand strokes arrive as many mouse points; keep the shape but drop the noise (~5 m). */
export function finishFreehand(pts: LngLat[]): LngLat[] {
  const s = pts.length > 3 ? simplify(pts, 0.00005) : pts;
  return s.filter((p, i) => i === 0 || haversineM(p, s[i - 1]) > 1).map(r6);
}

export function moveVertex(fs: TFeature[], id: string, index: number, to: LngLat): TFeature[] {
  return fs.map((f) => (f.id === id ? (f.kind === "circle" ? moveCircle(f, index, to) : { ...f, coords: f.coords.map((p, i) => (i === index ? r6(to) : p)) }) : f));
}
export function insertVertex(fs: TFeature[], id: string, after: number, at: LngLat): TFeature[] {
  return fs.map((f) => (f.id === id && f.kind !== "circle" ? { ...f, coords: [...f.coords.slice(0, after + 1), r6(at), ...f.coords.slice(after + 1)] } : f));
}
export function deleteVertex(fs: TFeature[], id: string, index: number): TFeature[] {
  return fs.map((f) => {
    if (f.id !== id || f.kind === "circle") return f;
    const min = f.kind === "polygon" ? 3 : 2;
    return f.coords.length > min ? { ...f, coords: f.coords.filter((_, i) => i !== index) } : f;
  });
}
/** Vertex handles plus midpoints (drag a midpoint to insert a vertex). */
export const HANDLE_MIN_ZOOM = 9;
/** Hide every handle when the shape's screen box is smaller than this, in both axes. */
export const HANDLE_MIN_SPAN_PX = 80;
/** Drop a vertex handle if it is closer than this (in screen pixels) to the last one kept. */
export const HANDLE_MIN_GAP_PX = 10;
/** Only show an "add point" midpoint when the segment is at least this long on screen. */
export const HANDLE_MID_MIN_GAP_PX = 16;
export type HandleProject = (p: LngLat) => { x: number; y: number };
const EMPTY_HANDLES: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export function handlesFor(f: TFeature | undefined, opts?: { zoom?: number; project?: HandleProject }): GeoJSON.FeatureCollection {
  if (!f) return EMPTY_HANDLES;
  // Circle: a centre handle (moves it) and an edge handle (sets the radius); no midpoints.
  if (f.kind === "circle") return f.coords.length >= 2 ? { type: "FeatureCollection", features: f.coords.slice(0, 2).map((c, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { i, mid: 0 } })) } : EMPTY_HANDLES;
  const isShape = f.kind === "line" || f.kind === "polygon" || f.kind === "freehand";
  // Markers and labels have a single handle; hiding them at low zoom is not needed.
  if (isShape && opts?.zoom != null && opts.zoom < HANDLE_MIN_ZOOM) return EMPTY_HANDLES;

  const project = opts?.project;
  if (isShape && project && f.coords.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of f.coords) {
      const p = project(c);
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (maxX - minX < HANDLE_MIN_SPAN_PX && maxY - minY < HANDLE_MIN_SPAN_PX) return EMPTY_HANDLES;
  }

  const kept: number[] = [];
  if (isShape && project) {
    const xy = f.coords.map(project);
    let last: { x: number; y: number } | null = null;
    for (let i = 0; i < f.coords.length; i++) {
      const p = xy[i];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= HANDLE_MIN_GAP_PX) { kept.push(i); last = p; }
    }
    const lastI = f.coords.length - 1;
    if (kept[kept.length - 1] !== lastI) {
      const p = xy[lastI], prev = xy[kept[kept.length - 1]], first = xy[kept[0]];
      const farPrev = Math.hypot(p.x - prev.x, p.y - prev.y) >= HANDLE_MIN_GAP_PX;
      const farFirst = f.kind !== "polygon" || Math.hypot(p.x - first.x, p.y - first.y) >= HANDLE_MIN_GAP_PX;
      if (farPrev && farFirst) kept.push(lastI);
    }
  } else {
    for (let i = 0; i < f.coords.length; i++) kept.push(i);
  }

  const keptSet = new Set(kept);
  const pts: GeoJSON.Feature[] = kept.map((i) => ({ type: "Feature", geometry: { type: "Point", coordinates: f.coords[i] }, properties: { i, mid: 0 } }));
  if (isShape) {
    const n = f.kind === "polygon" ? f.coords.length : f.coords.length - 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % f.coords.length;
      if (!keptSet.has(i) || !keptSet.has(j)) continue;
      const a = f.coords[i], b = f.coords[j];
      if (project) {
        const pa = project(a), pb = project(b);
        if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < HANDLE_MID_MIN_GAP_PX) continue;
      }
      pts.push({ type: "Feature", geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }, properties: { i, mid: 1 } });
    }
  }
  return { type: "FeatureCollection", features: pts };
}
export function describe(f: TFeature): string {
  if (f.kind === "circle") { const r = circleRadius(f); return `Circle radius ${fmtDist(r)} · area ${fmtArea(Math.PI * r * r)}`; }
  if (f.kind === "polygon") return `Area ${fmtArea(measureArea(f.coords))} · perimeter ${fmtDist(perimeter(f.coords))}`;
  if (f.kind === "line" || f.kind === "freehand") return `Length ${fmtDist(measureLine(f.coords))}`;
  return f.kind === "text" ? `Label “${f.text ?? ""}”` : `${f.marker === "fence" ? "Fence" : f.marker === "barricade" ? "Barricade" : "Pin"} marker`;
}
export function fmtDist(m: number) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 100_000 ? 2 : 0)} km`; }
export function fmtArea(m2: number) { return m2 < 10_000 ? `${Math.round(m2)} m²` : m2 < 1_000_000 ? `${(m2 / 10_000).toFixed(2)} ha` : `${(m2 / 1_000_000).toFixed(m2 < 100_000_000 ? 2 : 0)} km²`; }

/* ---------- Measurements: kept on the map (several at once), each removable.
   Distance lines follow the map style. Area measurements keep the user-chosen picker colour. ---------- */
export interface Measurement { id: string; kind: "line" | "area"; pts: LngLat[]; color?: string }
export const MEASURE_MAX = 50;
const HEX = /^#[0-9a-fA-F]{6}$/;
/** A valid palette (or GeoJSON) colour, or the first palette colour when the value is missing or bad. */
export function asHexColor(v: unknown, fallback: string = PALETTE[0]): string {
  return typeof v === "string" && HEX.test(v) ? v : fallback;
}
/** Contrasting casing/halo so a picked area colour stays readable on either basemap. */
export function contrastInk(color: string): { casing: string; halo: string } {
  const n = parseInt(color.slice(1), 16);
  if (!Number.isFinite(n)) return { casing: "#0B1220", halo: "#0B1220" };
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 180 ? "#0B1220" : "#FFFFFF";
  return { casing: ink, halo: ink };
}
/** A finished measurement is kept only when it has enough points (2 for a distance, 3 for an area). */
export const measurementValid = (m: Pick<Measurement, "kind" | "pts">) => m.pts.length >= (m.kind === "line" ? 2 : 3);
export function addMeasurement(list: Measurement[], m: Measurement): Measurement[] {
  if (!measurementValid(m)) return list;
  const item: Measurement = { id: m.id, kind: m.kind, pts: m.pts.map(r6) };
  if (item.kind === "area") item.color = asHexColor(m.color);
  return [...list.filter((x) => x.id !== item.id), item].slice(-MEASURE_MAX);
}
export const removeMeasurement = (list: Measurement[], id: string) => list.filter((m) => m.id !== id);
export function measurementLabel(m: Pick<Measurement, "kind" | "pts">): string {
  return m.kind === "line" ? fmtDist(measureLine(m.pts)) : `${fmtArea(measureArea(m.pts))} · ${fmtDist(perimeter(m.pts))}`;
}
/** Measurements saved in localStorage (bad entries are dropped). Area colours are kept; distance never stores a colour. */
export function parseMeasurements(raw: unknown): Measurement[] {
  if (!Array.isArray(raw)) return [];
  const ok = (p: unknown): p is LngLat => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n));
  return raw.flatMap((m): Measurement[] => {
    const o = m as Partial<Measurement>;
    if (!o || (o.kind !== "line" && o.kind !== "area") || !Array.isArray(o.pts) || !o.pts.every(ok)) return [];
    const x: Measurement = { id: typeof o.id === "string" ? o.id : newId(), kind: o.kind, pts: o.pts };
    if (x.kind === "area") x.color = asHexColor(o.color);
    return measurementValid(x) ? [x] : [];
  }).slice(-MEASURE_MAX);
}

/** Distance-line style: a thin dashed stroke. White on Night, near-black on Day/OSM. Not used for area fills. */
export const MEASURE_LINE_WIDTH = 1.5;
/** Dash and gap, in multiples of the line width, giving a '- - - -' pattern. */
export const MEASURE_LINE_DASH = [3, 3] as const;
export function measureColors(theme: "dark" | "light") {
  return theme === "dark"
    ? { line: "#FFFFFF", text: "#FFFFFF", halo: "#07101F", point: "#FFFFFF", pointStroke: "#07101F" }
    : { line: "#0B1220", text: "#0B1220", halo: "#FFFFFF", point: "#0B1220", pointStroke: "#FFFFFF" };
}

type MeasureCurrent = { kind: "line" | "area"; pts: LngLat[]; done: boolean; color?: string };
/** Every kept measurement plus the one being drawn (with the pointer as its next point), as map features with labels. */
export function measureFeatures(list: Measurement[], current: MeasureCurrent | null, hover: LngLat | null, selected?: string | null): GeoJSON.FeatureCollection {
  const out: GeoJSON.Feature[] = [];
  const draw = (id: string, kind: "line" | "area", pts: LngLat[], color?: string) => {
    const sel = id === selected ? 1 : 0;
    const col = kind === "area" ? asHexColor(color) : undefined;
    const ink = col ? contrastInk(col) : undefined;
    const label = kind === "line" && pts.length >= 2 ? fmtDist(measureLine(pts)) : kind === "area" && pts.length >= 3 ? fmtArea(measureArea(pts)) : undefined;
    const props = { id, sel, kind, ...(col ? { color: col, casing: ink!.casing, halo: ink!.halo } : {}) };
    pts.forEach((p) => out.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: { ...props } }));
    if (kind === "line" && pts.length >= 2) {
      out.push({ type: "Feature", geometry: { type: "LineString", coordinates: pts }, properties: { ...props, ...(label ? { label } : {}) } });
      out.push({ type: "Feature", geometry: { type: "Point", coordinates: pts[pts.length - 1] }, properties: { ...props, label } });
    }
    if (kind === "area" && pts.length >= 3) {
      out.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] }, properties: { ...props, ...(label ? { label } : {}) } });
      out.push({ type: "Feature", geometry: { type: "Point", coordinates: pts[pts.length - 1] }, properties: { ...props, label } });
    } else if (kind === "area" && pts.length === 2) out.push({ type: "Feature", geometry: { type: "LineString", coordinates: pts }, properties: { ...props } });
  };
  for (const m of list) draw(m.id, m.kind, m.pts, m.color);
  if (current) draw("__current", current.kind, !current.done && hover ? [...current.pts, hover] : current.pts, current.color);
  return { type: "FeatureCollection", features: out };
}
