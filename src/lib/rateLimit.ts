const hits = new Map<string, { n: number; reset: number }>();
let lastSweep = 0;

/** Small in-process limiter (single web container). Returns false when over the limit. */
export function allow(key: string, max: number, windowMs: number) {
  const now = Date.now();
  if (now - lastSweep > 60_000 || hits.size > 20_000) sweep(now);
  const h = hits.get(key);
  if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return true; }
  h.n++;
  return h.n <= max;
}

/** Forget a key (e.g. after a successful sign-in). */
export function clearLimit(key: string) { hits.delete(key); }

/** Drops expired windows so the map cannot grow without bound. */
export function sweep(now = Date.now()) {
  lastSweep = now;
  for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
  return hits.size;
}

/**
 * Shared limiter: Redis INCR with a window expiry when REDIS_URL is set, so limits hold across web containers and the worker.
 * Falls back to the in-process limiter when Redis is absent or unreachable.
 */
export async function allowShared(key: string, max: number, windowMs: number): Promise<boolean> {
  const { redis } = await import("./redis");
  const c = await redis();
  if (!c) return allow(key, max, windowMs);
  try {
    const k = `sc:rl:${key}`;
    const n = await c.incr(k);
    if (n === 1) await c.pexpire(k, windowMs);
    return n <= max;
  } catch { return allow(key, max, windowMs); }
}
export async function clearShared(key: string) {
  clearLimit(key);
  const { redis } = await import("./redis");
  const c = await redis(); if (c) await c.del(`sc:rl:${key}`).catch(() => 0);
}
