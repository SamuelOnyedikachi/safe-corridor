const hits = new Map<string, { n: number; reset: number }>();
/** Small in-process limiter (single web container). Returns false when over the limit. */
export function allow(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return true; }
  h.n++;
  return h.n <= max;
}
