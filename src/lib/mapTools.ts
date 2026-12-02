import { haversineM, pathLengthM, polygonAreaM2, simplify, type LngLat } from "./geo";

/**
 * Pure model behind the map toolkit (drawing, editing, history, measuring, GeoJSON import/export).
 * Kept free of MapLibre so it can be unit-tested and reused with any map library.
 */
export type ToolKind = "line" | "polygon" | "freehand" | "text" | "marker";
export type MarkerKind = "pin" | "fence" | "barricade";
export interface TFeature { id: string; kind: ToolKind; coords: LngLat[]; color: string; text?: string; marker?: MarkerKind }

export const PALETTE = ["#FF5A5F", "#F59E3B", "#F5B841", "#3DDC97", "#4EA8FF", "#A78BFA", "#E8EEF6"] as const;
let seq = 0;
export const newId = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;
const r6 = (p: LngLat): LngLat => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];

export function toGeoJSON(fs: TFeature[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: fs.flatMap((f): GeoJSON.Feature[] => {
      const props = { id: f.id, tool: f.kind, color: f.color, ...(f.text ? { text: f.text } : {}), ...(f.marker ? { marker: f.marker } : {}) };
      if (f.kind === "text" || f.kind === "marker") return f.coords[0] ? [{ type: "Feature", geometry: { type: "Point", coordinates: f.coords[0] }, properties: props }] : [];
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
  return fs.map((f) => (f.id === id ? { ...f, coords: f.coords.map((p, i) => (i === index ? r6(to) : p)) } : f));
}
export function insertVertex(fs: TFeature[], id: string, after: number, at: LngLat): TFeature[] {
  return fs.map((f) => (f.id === id ? { ...f, coords: [...f.coords.slice(0, after + 1), r6(at), ...f.coords.slice(after + 1)] } : f));
}
export function deleteVertex(fs: TFeature[], id: string, index: number): TFeature[] {
  return fs.map((f) => {
    if (f.id !== id) return f;
    const min = f.kind === "polygon" ? 3 : 2;
    return f.coords.length > min ? { ...f, coords: f.coords.filter((_, i) => i !== index) } : f;
  });
}
/** Vertex handles plus midpoints (drag a midpoint to insert a vertex). */
export function handlesFor(f: TFeature | undefined): GeoJSON.FeatureCollection {
  if (!f) return { type: "FeatureCollection", features: [] };
  const pts: GeoJSON.Feature[] = f.coords.map((p, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: { i, mid: 0 } }));
  if (f.kind === "line" || f.kind === "polygon" || f.kind === "freehand") {
    const n = f.kind === "polygon" ? f.coords.length : f.coords.length - 1;
    for (let i = 0; i < n; i++) { const a = f.coords[i], b = f.coords[(i + 1) % f.coords.length]; pts.push({ type: "Feature", geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }, properties: { i, mid: 1 } }); }
  }
  return { type: "FeatureCollection", features: pts };
}
export function describe(f: TFeature): string {
  if (f.kind === "polygon") return `Area ${fmtArea(measureArea(f.coords))} · perimeter ${fmtDist(perimeter(f.coords))}`;
  if (f.kind === "line" || f.kind === "freehand") return `Length ${fmtDist(measureLine(f.coords))}`;
  return f.kind === "text" ? `Label “${f.text ?? ""}”` : `${f.marker === "fence" ? "Fence" : f.marker === "barricade" ? "Barricade" : "Pin"} marker`;
}
export function fmtDist(m: number) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 100_000 ? 2 : 0)} km`; }
export function fmtArea(m2: number) { return m2 < 10_000 ? `${Math.round(m2)} m²` : m2 < 1_000_000 ? `${(m2 / 10_000).toFixed(2)} ha` : `${(m2 / 1_000_000).toFixed(m2 < 100_000_000 ? 2 : 0)} km²`; }
