import type { Redis as RedisClient } from "ioredis";

/**
 * Optional Redis (REDIS_URL). Used for shared rate limits, live-update pub/sub between web and worker, and small caches.
 * Without REDIS_URL every caller falls back to the in-process code, so a single-container deploy keeps working.
 */
const g = globalThis as unknown as { __redis?: RedisClient | null; __redisSubs?: RedisClient | null; __redisDown?: number };

export const redisUrl = () => (process.env.REDIS_URL ?? "").trim();
export const redisConfigured = () => !!redisUrl();

async function make(offlineQueue = false): Promise<RedisClient | null> {
  if (!redisConfigured()) return null;
  const { Redis } = await import("ioredis");
  const c = new Redis(redisUrl(), { lazyConnect: false, maxRetriesPerRequest: 1, enableOfflineQueue: offlineQueue, connectTimeout: 3000, retryStrategy: (n) => Math.min(n * 500, 5000) });
  c.on("error", (e) => { if (!g.__redisDown || Date.now() - g.__redisDown > 60_000) { g.__redisDown = Date.now(); console.warn(`[redis] ${e.message}; using in-process fallback`); } });
  return c;
}

export async function redis(): Promise<RedisClient | null> {
  if (g.__redis === undefined) g.__redis = await make();
  const c = g.__redis;
  if (!c) return null;
  if (c.status !== "ready") {
    if (c.status === "connecting" || c.status === "connect" || c.status === "reconnecting") {
      await new Promise((r) => setTimeout(r, 50));
      if ((c.status as string) !== "ready") return null;
    } else return null;
  }
  return c;
}

/**
 * A separate connection for SUBSCRIBE (a subscribed connection cannot run other commands). It queues commands while
 * connecting, so a SUBSCRIBE issued at start-up is sent once Redis is reachable, and ioredis re-subscribes after a reconnect.
 */
export async function redisSubscriber(): Promise<RedisClient | null> {
  if (g.__redisSubs === undefined) g.__redisSubs = await make(true);
  return g.__redisSubs ?? null;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const c = await redis(); if (!c) return null;
  try { const v = await c.get(`sc:cache:${key}`); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
}
export async function cacheSet(key: string, value: unknown, ttlSec: number) {
  const c = await redis(); if (!c) return;
  try { await c.set(`sc:cache:${key}`, JSON.stringify(value), "EX", ttlSec); } catch { /* cache is best effort */ }
}
export async function cacheDel(key: string) { const c = await redis(); if (c) await c.del(`sc:cache:${key}`).catch(() => 0); }
