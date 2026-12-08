import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { LngLat } from "@/lib/geo";

/**
 * Route geometry is large (hundreds of points per road) and almost never changes, but the worker used to re-read it for every
 * live trip several times per tick. This keeps it in memory for a few minutes, so a tick moves ids and positions, not roads.
 * An edited route is picked up within TTL_MS.
 */
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { path: LngLat[]; at: number }>();

export async function routePaths(ids: string[]): Promise<Map<string, LngLat[]>> {
  const now = Date.now();
  const out = new Map<string, LngLat[]>();
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const hit = cache.get(id);
    if (hit && now - hit.at < TTL_MS) out.set(id, hit.path); else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 200) {
    const rows = await db.select({ id: schema.routes.id, path: schema.routes.path }).from(schema.routes).where(inArray(schema.routes.id, missing.slice(i, i + 200)));
    for (const r of rows) { const path = r.path as LngLat[]; cache.set(r.id, { path, at: now }); out.set(r.id, path); }
  }
  if (cache.size > 2000) for (const [k, v] of cache) if (now - v.at >= TTL_MS) cache.delete(k);
  return out;
}

export async function routePath(id: string): Promise<LngLat[] | null> {
  return (await routePaths([id])).get(id) ?? null;
}
