import { and, asc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { centroidOf, haversineM, type LngLat } from "./geo";
import { nearestTown } from "./towns";

export const ADVISORY_KINDS = {
  roadblock: { label: "Roadblock", color: "#F59E3B" },
  flood: { label: "Flooding", color: "#4EA8FF" },
  closure: { label: "Road closed", color: "#FF5A5F" },
  construction: { label: "Roadworks", color: "#F5B841" },
  security: { label: "Security alert", color: "#E5484D" },
  other: { label: "Advisory", color: "#A78BFA" },
} as const;
export type AdvisoryKind = keyof typeof ADVISORY_KINDS;
export const isAdvisoryKind = (k: string): k is AdvisoryKind => k in ADVISORY_KINDS;

export interface ShapeFeature { type: "Feature"; geometry: { type: "Point" | "LineString" | "Polygon"; coordinates: unknown }; properties: { tool?: string; color?: string; text?: string; marker?: string } }
export interface Shapes { type: "FeatureCollection"; features: ShapeFeature[] }

const inNg = (p: unknown): p is LngLat => Array.isArray(p) && p.length >= 2 && typeof p[0] === "number" && typeof p[1] === "number" && p[0] >= 2 && p[0] <= 15.5 && p[1] >= 3.5 && p[1] <= 14.5;
const round = (p: LngLat): LngLat => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];

/** Accepts only Point / LineString / Polygon inside Nigeria, with whitelisted styling properties. Returns null when nothing valid is left. */
export function cleanShapes(input: unknown, maxFeatures = 200, maxCoords = 6000): Shapes | null {
  const feats: unknown[] = (input as { features?: unknown[] })?.features ?? (Array.isArray(input) ? input : []);
  const out: ShapeFeature[] = [];
  let coords = 0;
  for (const f of feats.slice(0, maxFeatures)) {
    const g = (f as { geometry?: { type?: string; coordinates?: unknown } })?.geometry;
    const pr = ((f as { properties?: Record<string, unknown> })?.properties ?? {}) as Record<string, unknown>;
    const props = {
      tool: typeof pr.tool === "string" ? pr.tool.slice(0, 20) : undefined,
      color: typeof pr.color === "string" && /^#[0-9a-fA-F]{6}$/.test(pr.color) ? pr.color : undefined,
      text: typeof pr.text === "string" ? pr.text.slice(0, 80) : undefined,
      marker: typeof pr.marker === "string" ? pr.marker.slice(0, 20) : undefined,
    };
    if (!g) continue;
    if (g.type === "Point" && inNg(g.coordinates)) { out.push({ type: "Feature", geometry: { type: "Point", coordinates: round(g.coordinates) }, properties: props }); coords++; }
    else if (g.type === "LineString" && Array.isArray(g.coordinates) && g.coordinates.length >= 2 && g.coordinates.every(inNg)) { out.push({ type: "Feature", geometry: { type: "LineString", coordinates: (g.coordinates as LngLat[]).map(round) }, properties: props }); coords += g.coordinates.length; }
    else if (g.type === "Polygon" && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0]) && (g.coordinates[0] as unknown[]).length >= 4 && (g.coordinates[0] as unknown[]).every(inNg)) { out.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [(g.coordinates[0] as LngLat[]).map(round)] }, properties: props }); coords += (g.coordinates[0] as unknown[]).length; }
    if (coords > maxCoords) return null;
  }
  return out.length ? { type: "FeatureCollection", features: out } : null;
}

export function shapePoints(s: Shapes): LngLat[] {
  return s.features.flatMap((f) => f.geometry.type === "Point" ? [f.geometry.coordinates as LngLat] : f.geometry.type === "LineString" ? (f.geometry.coordinates as LngLat[]) : (f.geometry.coordinates as LngLat[][])[0]);
}
export function describeArea(pts: LngLat[]) {
  const c = centroidOf(pts);
  const names = [...new Set([nearestTown(pts[0]).name, nearestTown(c).name, nearestTown(pts[pts.length - 1]).name])];
  return { center: c, area: names.slice(0, 2).join(" – ") };
}

export async function activeAdvisories(now = new Date()) {
  return db.select().from(schema.advisories)
    .where(and(eq(schema.advisories.active, true), lte(schema.advisories.startsAt, now), or(isNull(schema.advisories.expiresAt), gt(schema.advisories.expiresAt, now))))
    .orderBy(asc(schema.advisories.createdAt)).limit(300);
}

/** What a signed-out visitor may see: kind, title, a point rounded to about 2 km, and the nearest towns. No shapes, no notes. */
export function publicAdvisory(a: typeof schema.advisories.$inferSelect) {
  const q = (n: number) => Math.round(n / 0.02) * 0.02;
  return { id: a.id, kind: a.kind, title: a.title, severity: a.severity, center: [Number(q(a.centerLon).toFixed(2)), Number(q(a.centerLat).toFixed(2))] as LngLat, area: a.area ?? "", until: a.expiresAt?.toISOString() ?? null };
}

export const LANDMARK_KINDS = { police: "Police", hospital: "Hospital", frsc: "FRSC", fuel: "Fuel station", other: "Other" } as const;
export type LandmarkKind = keyof typeof LANDMARK_KINDS;

/** Nearest active landmarks of each kind within `maxKm`, closest first (straight-line distance). */
export async function nearestLandmarks(p: LngLat, opts: { perKind?: number; maxKm?: number } = {}) {
  const perKind = opts.perKind ?? 3, maxM = (opts.maxKm ?? 150) * 1000;
  const dLat = (opts.maxKm ?? 150) / 110, dLon = dLat / Math.max(0.3, Math.cos((p[1] * Math.PI) / 180));
  const rows = await db.select().from(schema.landmarks).where(and(eq(schema.landmarks.active, true),
    lte(schema.landmarks.lat, p[1] + dLat), gt(schema.landmarks.lat, p[1] - dLat), lte(schema.landmarks.lon, p[0] + dLon), gt(schema.landmarks.lon, p[0] - dLon)));
  const withD = rows.map((l) => ({ ...l, distanceM: haversineM(p, [l.lon, l.lat]) })).filter((l) => l.distanceM <= maxM).sort((a, b) => a.distanceM - b.distanceM);
  const out: Record<string, typeof withD> = {};
  for (const k of Object.keys(LANDMARK_KINDS)) out[k] = withD.filter((l) => l.kind === k).slice(0, perKind);
  return out;
}
