/**
 * Map areas for the Query area tool and the assistant's area filter (pure; shared by browser and server).
 * An area is a polygon, a circle or a line with a buffer. It is validated and bounded here, then turned into fixed SQL
 * (sql.ts) with bound parameters only. Nothing in an area is ever pasted into SQL text.
 */
import { z } from "zod";
import { distanceToPath, haversineM, pathLengthM, pointInPolygon, polygonAreaM2, simplify, type LngLat } from "@/lib/geo";
import { circleRing, destination, fmtArea, fmtDist } from "@/lib/mapTools";

export type AreaPart =
  | { kind: "polygon"; ring: LngLat[] }
  | { kind: "circle"; center: LngLat; radiusM: number }
  | { kind: "line"; path: LngLat[]; bufferM: number };
/** A drawn shape, or (multi) the union of several, e.g. an advisory with an area, a road and a point, or a district in pieces. */
export type AreaInput =
  | (Extract<AreaPart, { kind: "polygon" }> & { name?: string | null })
  | (Extract<AreaPart, { kind: "circle" }> & { name?: string | null })
  | (Extract<AreaPart, { kind: "line" }> & { name?: string | null })
  | { kind: "multi"; parts: AreaPart[]; name?: string | null };

export interface Area {
  input: AreaInput;
  /** e.g. "Circle, 5.0 km radius" or the shape's own name. */
  label: string;
  /** Size in words, e.g. "78.5 km²". */
  size: string;
  areaM2: number;
  center: LngLat;
  bbox: [number, number, number, number];
  /** multi only: each part, normalised (circles stay circles). */
  parts?: Area[];
}

export const AREA_LIMITS = { maxParts: 60, maxVertices: 2000, maxLinePoints: 400, minRadiusM: 50, maxRadiusM: 300_000, minBufferM: 50, maxBufferM: 25_000, maxAreaKm2: 400_000 } as const;
/** Generous box around Nigeria (and the borders); areas must touch it. */
const NG_BOX: [number, number, number, number] = [1.5, 3.0, 16.0, 15.0];

const pt = z.tuple([z.number().finite(), z.number().finite()]).refine(([lo, la]) => lo >= -180 && lo <= 180 && la >= -90 && la <= 90);
const name = z.string().trim().max(80).nullable().optional();
const PartPolygon = z.object({ kind: z.literal("polygon"), ring: z.array(pt).min(3).max(AREA_LIMITS.maxVertices), name });
const PartCircle = z.object({ kind: z.literal("circle"), center: pt, radiusM: z.number().finite(), name });
const PartLine = z.object({ kind: z.literal("line"), path: z.array(pt).min(2).max(AREA_LIMITS.maxVertices), bufferM: z.number().finite().optional(), name });
const Part = z.discriminatedUnion("kind", [PartPolygon, PartCircle, PartLine]);
const Schema = z.discriminatedUnion("kind", [
  PartPolygon, PartCircle, PartLine,
  z.object({ kind: z.literal("multi"), parts: z.array(Part).min(1).max(AREA_LIMITS.maxParts), name }),
]);

const r6 = (p: LngLat): LngLat => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

function bboxOf(pts: LngLat[], padM = 0): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  const dLat = padM / 110_574, dLon = padM / (111_320 * Math.max(0.2, Math.cos(((b + d) / 2) * Math.PI / 180)));
  return [a - dLon, b - dLat, c + dLon, d + dLat];
}

/** Validates, bounds and describes an area. Polygons are closed rings without the repeated last point. */
export function normalizeArea(raw: unknown): { ok: true; area: Area } | { ok: false; error: string } {
  const p = Schema.safeParse(raw);
  if (!p.success) return { ok: false, error: "That shape can't be used as an area." };
  const nm = p.data.name?.trim() || null;
  let input: AreaInput, areaM2: number, center: LngLat, bbox: Area["bbox"], label: string;
  let parts: Area[] | undefined;
  if (p.data.kind === "multi") {
    const total = p.data.parts.reduce((n, x) => n + (x.kind === "polygon" ? x.ring.length : x.kind === "line" ? x.path.length : 1), 0);
    if (total > AREA_LIMITS.maxVertices * 2) return { ok: false, error: "That shape is too detailed to use as an area." };
    parts = [];
    for (const x of p.data.parts) { const r = normalizeArea({ ...x, name: null }); if (r.ok) parts.push(r.area); }
    if (!parts.length) return { ok: false, error: "That shape can't be used as an area." };
    if (parts.length === 1) {
      const only = parts[0]!;
      return { ok: true, area: { ...only, input: { ...only.input, name: nm } as AreaInput, label: nm ?? only.label } };
    }
    input = { kind: "multi", parts: parts.map((a) => { const { name: _n, ...rest } = a.input as AreaInput & { name?: unknown }; void _n; return rest as AreaPart; }), name: nm };
    areaM2 = parts.reduce((n, a) => n + a.areaM2, 0);
    bbox = [Math.min(...parts.map((a) => a.bbox[0])), Math.min(...parts.map((a) => a.bbox[1])), Math.max(...parts.map((a) => a.bbox[2])), Math.max(...parts.map((a) => a.bbox[3]))];
    center = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    label = nm ?? `${parts.length} shapes`;
  } else if (p.data.kind === "circle") {
    const radiusM = clamp(p.data.radiusM, AREA_LIMITS.minRadiusM, AREA_LIMITS.maxRadiusM);
    input = { kind: "circle", center: r6(p.data.center), radiusM: Math.round(radiusM), name: nm };
    areaM2 = Math.PI * radiusM * radiusM; center = input.center;
    bbox = bboxOf([center], radiusM);
    label = nm ?? `Circle, ${fmtDist(radiusM)} radius`;
  } else if (p.data.kind === "polygon") {
    let ring = p.data.ring.map(r6);
    const f = ring[0]!, l = ring[ring.length - 1]!;
    if (f[0] === l[0] && f[1] === l[1]) ring = ring.slice(0, -1);
    if (ring.length < 3) return { ok: false, error: "An area needs at least 3 corners." };
    input = { kind: "polygon", ring, name: nm };
    areaM2 = polygonAreaM2(ring);
    bbox = bboxOf(ring);
    center = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    label = nm ?? `Area, ${ring.length} corners`;
  } else {
    let path = p.data.path.map(r6);
    for (let tol = 0.0002; path.length > AREA_LIMITS.maxLinePoints; tol *= 2) path = simplify(p.data.path.map(r6), tol);
    const bufferM = Math.round(clamp(p.data.bufferM ?? 1000, AREA_LIMITS.minBufferM, AREA_LIMITS.maxBufferM));
    input = { kind: "line", path, bufferM, name: nm };
    const len = pathLengthM(path);
    areaM2 = len * 2 * bufferM + Math.PI * bufferM * bufferM;
    bbox = bboxOf(path, bufferM);
    center = path[Math.floor(path.length / 2)]!;
    label = nm ?? `${fmtDist(len)} line, ${fmtDist(bufferM)} either side`;
  }
  if (!(areaM2 > 0)) return { ok: false, error: "That area is empty." };
  if (areaM2 / 1e6 > AREA_LIMITS.maxAreaKm2) return { ok: false, error: "That area is too large. Draw a smaller one (up to 400,000 km²)." };
  if (bbox[2] < NG_BOX[0] || bbox[0] > NG_BOX[2] || bbox[3] < NG_BOX[1] || bbox[1] > NG_BOX[3]) return { ok: false, error: "That area is outside Nigeria." };
  return { ok: true, area: { input, label, size: fmtArea(areaM2), areaM2, center: r6(center), bbox, ...(parts ? { parts } : {}) } };
}

/** Same test the SQL applies (used for advisories in code, client-side previews and tests). */
export function pointInArea(a: Area, p: LngLat): boolean {
  const [x0, y0, x1, y1] = a.bbox;
  if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) return false;
  const i = a.input;
  if (i.kind === "multi") return (a.parts ?? []).some((x) => pointInArea(x, p));
  if (i.kind === "circle") return haversineM(i.center, p) <= i.radiusM;
  if (i.kind === "polygon") return pointInPolygon(p, i.ring);
  return distanceToPath(p, i.path).distanceM <= i.bufferM;
}

/**
 * The polygons the SQL tests against: the ring itself; a circle as a 64-point ring; a buffered line as one quadrilateral
 * per segment plus a 16-point disc at every vertex (their union is the buffer).
 */
export function areaPolygons(a: Area): LngLat[][] {
  const i = a.input;
  if (i.kind === "multi") return (a.parts ?? []).flatMap(areaPolygons);
  if (i.kind === "polygon") return [i.ring];
  if (i.kind === "circle") return [circleRing(i.center, i.radiusM, 64)];
  const out: LngLat[][] = [];
  for (let k = 1; k < i.path.length; k++) {
    const p = i.path[k - 1]!, q = i.path[k]!;
    if (haversineM(p, q) < 1) continue;
    const br = (Math.atan2((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]) * 180) / Math.PI;
    out.push([destination(p, i.bufferM, br - 90), destination(q, i.bufferM, br - 90), destination(q, i.bufferM, br + 90), destination(p, i.bufferM, br + 90)]);
  }
  for (const v of i.path) out.push(circleRing(v, i.bufferM, 16));
  return out;
}

/** GeoJSON outline of the area (for drawing it on the map). */
export function areaGeoJSON(a: Area): GeoJSON.Feature {
  const i = a.input;
  if (i.kind === "multi") return { type: "Feature", geometry: { type: "GeometryCollection", geometries: areaFeatures(a).map((f) => f.geometry) }, properties: {} };
  if (i.kind === "line") return { type: "Feature", geometry: { type: "LineString", coordinates: i.path }, properties: { bufferM: i.bufferM } };
  const ring = i.kind === "circle" ? circleRing(i.center, i.radiusM, 64) : i.ring;
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [[...ring, ring[0]!]] }, properties: {} };
}

/**
 * Outline features for drawing an area on the map: polygons and circles as polygons, lines as LineStrings carrying
 * `bufferM` (and `k`, the buffer width in pixels at zoom 0, for a to-scale line-width expression).
 */
export function areaFeatures(a: Area): GeoJSON.Feature[] {
  if (a.input.kind === "multi") return (a.parts ?? []).flatMap(areaFeatures);
  const i = a.input;
  if (i.kind === "line") return [{ type: "Feature", geometry: { type: "LineString", coordinates: i.path }, properties: { bufferM: i.bufferM, k: (2 * i.bufferM) / (156543.03 * Math.cos((i.path[0]![1] * Math.PI) / 180)) } }];
  const ring = i.kind === "circle" ? circleRing(i.center, i.radiusM, 64) : i.ring;
  return [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[...ring, ring[0]!]] }, properties: {} }];
}

/** Every vertex (circle edges included), for zooming the map to the area. */
export function areaBounds(a: Area): [[number, number], [number, number]] {
  return [[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]];
}

/** A short, model-safe description of the area (no personal data). */
export function areaDescription(a: Area): string {
  return `${a.label} (${a.size}, centred near ${a.center[1].toFixed(3)}°N ${a.center[0].toFixed(3)}°E)`;
}
