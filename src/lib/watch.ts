import { sql } from "drizzle-orm";
import { db } from "@/db";
import { redis, redisConfigured } from "@/lib/redis";

/**
 * "Is anyone looking at the live map right now?" Web processes call touchWatch() whenever they serve live data (WebSocket
 * push, SSE, the home-page map feed, a family link). The worker reads it through isWatched() to decide how often to run the
 * simulation and the live push. Redis carries the flag between containers (key expires by itself after 90 s).
 * Without Redis the two processes cannot share it, so isWatched() answers true and nothing slows down (the safe default).
 */
const KEY = "sc:watch";
const TTL_SEC = 90;
const g = globalThis as unknown as { __watchTouched?: number };

export function touchWatch(): void {
  if (!redisConfigured()) return;
  const now = Date.now();
  if (now - (g.__watchTouched ?? 0) < 15_000) return;
  g.__watchTouched = now;
  // The first touch after the flag expired also wakes the worker, so it leaves its slow idle pace within seconds
  // instead of finishing a 60 s sleep. Later touches only refresh the flag.
  void redis().then(async (c) => {
    if (!c) return;
    const first = await c.set(KEY, String(now), "EX", TTL_SEC, "NX");
    if (first) { const { publishLive } = await import("./bus"); await publishLive("watch"); }
    else await c.set(KEY, String(now), "EX", TTL_SEC);
  }).catch(() => undefined);
}

export async function isWatched(): Promise<boolean> {
  if (!redisConfigured()) return true;
  const c = await redis();
  if (!c) return true;
  try { return (await c.exists(KEY)) === 1; } catch { return true; }
}

/**
 * True when something real needs the short worker tick: an open incident, a trip on the road, or messages waiting to go out.
 * The simulation's own trips and incidents do not count (they are made up), so an unwatched simulation can tick slowly. One query.
 * The walkthrough accounts (slug sc-demo-*) are treated as real. On a database error it answers true (keep the short tick).
 */
export async function hasRealWork(): Promise<boolean> {
  try {
    const r = await db.execute<{ busy: boolean }>(sql`
      with real as (select id from tenants where not (is_demo and slug not like 'sc-demo-%'))
      select (
        exists (select 1 from incidents i where i.status in ('open','acknowledged','confirmed') and i.tenant_id in (select id from real))
        or exists (select 1 from trips t where t.status = 'departed' and t.tenant_id in (select id from real))
        or exists (select 1 from outbox where status = 'pending' and attempts < 5)
      ) as busy`);
    return !!r[0]?.busy;
  } catch (e) { console.error("[worker] activity check failed", (e as Error).message); return true; }
}
