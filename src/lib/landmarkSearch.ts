/**
 * Nearest landmarks to a point and landmark autosuggest, for the map's Nearest landmark tool and the area query.
 * Only approved, active landmarks are returned (pending or rejected imports never show). With PostGIS the nearest
 * search orders by the KNN distance operator on geography; without it, a bounding box and the same distance in SQL.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { hasPostgis } from "@/lib/geoDb";
import { haversineM, type LngLat } from "@/lib/geo";
import { isLandmarkKind, LANDMARK_KINDS, type LandmarkKind } from "@/lib/landmarkKinds";

export interface LandmarkHit { id: string; name: string; kind: LandmarkKind; kindLabel: string; at: LngLat; state: string | null; lga: string | null; phone: string | null; verified: boolean; distanceM: number | null }

/** Kinds from a comma list (unknown kinds dropped). Empty = every kind. */
export const parseKinds = (raw: string | null | undefined): LandmarkKind[] => [...new Set(String(raw ?? "").split(",").map((s) => s.trim()).filter(isLandmarkKind))];

const kindWhere = (kinds: LandmarkKind[]): SQL => (kinds.length ? sql`and kind in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})` : sql``);
type Row = { id: string; name: string; kind: string; lat: number; lon: number; state: string | null; lga: string | null; phone: string | null; verified: boolean; d?: number | null };
const toHit = (r: Row, from: LngLat | null): LandmarkHit => ({
  id: r.id, name: r.name, kind: r.kind as LandmarkKind, kindLabel: LANDMARK_KINDS[r.kind as LandmarkKind] ?? r.kind, at: [Number(r.lon), Number(r.lat)],
  state: r.state, lga: r.lga, phone: r.phone, verified: !!r.verified, distanceM: from ? Math.round(haversineM(from, [Number(r.lon), Number(r.lat)])) : null,
});

/** The closest `limit` landmarks of the given kinds within `maxKm`, closest first. */
export async function nearestLandmarksTo(p: LngLat, opts: { kinds?: LandmarkKind[]; limit?: number; maxKm?: number } = {}): Promise<LandmarkHit[]> {
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 50), maxKm = Math.min(Math.max(opts.maxKm ?? 100, 1), 500);
  const kinds = opts.kinds ?? [];
  let rows: Row[];
  if (await hasPostgis()) {
    const here = sql`ST_SetSRID(ST_MakePoint(${p[0]}::float8, ${p[1]}::float8), 4326)::geography`;
    rows = [...await db.execute<Row>(sql`select id::text, name, kind, lat, lon, state, lga, phone, verified from landmarks
      where active and review_status = 'approved' ${kindWhere(kinds)}
        and ST_DWithin(ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography, ${here}, ${maxKm * 1000}::float8)
      order by ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography <-> ${here} limit ${limit}`)];
  } else {
    const dLat = maxKm / 110, dLon = dLat / Math.max(0.3, Math.cos((p[1] * Math.PI) / 180)), kx = 111.32 * Math.cos((p[1] * Math.PI) / 180);
    rows = [...await db.execute<Row>(sql`select id::text, name, kind, lat, lon, state, lga, phone, verified from landmarks
      where active and review_status = 'approved' ${kindWhere(kinds)}
        and lat between ${p[1] - dLat}::float8 and ${p[1] + dLat}::float8 and lon between ${p[0] - dLon}::float8 and ${p[0] + dLon}::float8
      order by power((lon - ${p[0]}::float8) * ${kx}::float8, 2) + power((lat - ${p[1]}::float8) * 110.57, 2) limit ${limit}`)];
  }
  return rows.map((r) => toHit(r, p)).filter((h) => (h.distanceM ?? 0) <= maxKm * 1000).sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
}

/** Autosuggest: names starting with the words first, then containing them; closest first when a point is given. */
export async function searchLandmarks(q: string, opts: { kinds?: LandmarkKind[]; near?: LngLat | null; limit?: number } = {}): Promise<LandmarkHit[]> {
  const term = q.trim().replace(/\s+/g, " ").slice(0, 60);
  if (term.length < 2) return [];
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
  const esc = term.replace(/[\\%_]/g, (c) => `\\${c}`);
  const near = opts.near ?? null;
  const order = near ? sql`power(lon - ${near[0]}::float8, 2) + power(lat - ${near[1]}::float8, 2)` : sql`name`;
  const rows = [...await db.execute<Row>(sql`select id::text, name, kind, lat, lon, state, lga, phone, verified from landmarks
    where active and review_status = 'approved' ${kindWhere(opts.kinds ?? [])}
      and (name ilike ${esc + "%"} or name ilike ${"% " + esc + "%"} or name ilike ${"%" + esc + "%"} or coalesce(lga, '') ilike ${esc + "%"} or coalesce(state, '') ilike ${esc + "%"})
    order by case when name ilike ${esc + "%"} then 0 when name ilike ${"% " + esc + "%"} then 1 else 2 end, ${order} limit ${limit}`)];
  return rows.map((r) => toHit(r, near));
}

/** Approved landmarks inside an area SQL condition (built by areaCond on lon/lat), nearest the centre first. */
export async function landmarksWhere(cond: SQL, center: LngLat, limit = 60): Promise<{ hits: LandmarkHit[]; byKind: Record<string, number>; total: number }> {
  const counts = [...await db.execute<{ kind: string; n: number }>(sql`select kind, count(*)::int n from landmarks where active and review_status = 'approved' and ${cond} group by kind`)];
  const rows = [...await db.execute<Row>(sql`select id::text, name, kind, lat, lon, state, lga, phone, verified from landmarks
    where active and review_status = 'approved' and ${cond}
    order by case when kind in ('police','frsc','hospital','health') then 0 else 1 end, power(lon - ${center[0]}::float8, 2) + power(lat - ${center[1]}::float8, 2) limit ${limit}`)];
  const byKind: Record<string, number> = {};
  for (const c of counts) byKind[c.kind] = Number(c.n);
  return { hits: rows.map((r) => toHit(r, center)), byKind, total: counts.reduce((s, c) => s + Number(c.n), 0) };
}
