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
