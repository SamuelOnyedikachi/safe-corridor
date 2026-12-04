import { sql } from "drizzle-orm";
import { db } from "@/db";

/**
 * PostGIS detection. Migration 0007 adds geography columns (positions.geog, parks.geog, trips.last_geog) and GiST indexes
 * only when PostGIS is installed. Code checks once per process (re-checked every 10 minutes) and otherwise uses the TypeScript geo maths.
 */
let state: { at: number; p: Promise<boolean> } | null = null;
export function hasPostgis(): Promise<boolean> {
  if (process.env.DISABLE_POSTGIS === "1") return Promise.resolve(false);
  if (!state || Date.now() - state.at > 600_000) {
    const p = db.execute<{ ok: boolean }>(sql`select exists(select 1 from pg_extension where extname = 'postgis')
      and exists(select 1 from information_schema.columns where table_name = 'trips' and column_name = 'last_geog') as ok`)
      .then((r) => !!r[0]?.ok).catch(() => false);
    state = { at: Date.now(), p };
  }
  return state.p;
}
export function resetPostgisCache() { state = null; }

let ts: Promise<boolean> | null = null;
export function hasTimescale(): Promise<boolean> {
  ts ??= db.execute<{ ok: boolean }>(sql`select exists(select 1 from pg_extension where extname = 'timescaledb') as ok`).then((r) => !!r[0]?.ok).catch(() => false);
  return ts;
}

/** The optional geofences.geog column (extensions.sql) exists: zone prefilters can use ST_DWithin. Re-checked every 10 minutes. */
let gf: { at: number; p: Promise<boolean> } | null = null;
export function hasGeofenceGeog(): Promise<boolean> {
  if (process.env.DISABLE_POSTGIS === "1") return Promise.resolve(false);
  if (!gf || Date.now() - gf.at > 600_000) {
    const p = db.execute<{ ok: boolean }>(sql`select exists(select 1 from information_schema.columns where table_name = 'geofences' and column_name = 'geog') as ok`)
      .then((r) => !!r[0]?.ok).catch(() => false);
    gf = { at: Date.now(), p };
  }
  return gf.p;
}
