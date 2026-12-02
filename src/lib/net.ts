/**
 * Client address behind the reverse proxy. Proxies append to X-Forwarded-For, so the left entries are whatever the
 * client sent and can be forged; the trustworthy one is the entry added by our own proxy, counted from the right.
 * TRUSTED_PROXY_HOPS = number of proxies we run in front of the app (Coolify/Traefik = 1).
 */
export function pickClientIp(xff: string | null, realIp: string | null, hops = trustedHops()): string | null {
  const parts = (xff ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (hops > 0 && parts.length) return parts[Math.max(0, parts.length - hops)].slice(0, 64);
  return realIp?.trim().slice(0, 64) || null;
}

export function trustedHops() {
  const n = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
}

export function requestIp(req: Request) {
  return pickClientIp(req.headers.get("x-forwarded-for"), req.headers.get("x-real-ip")) ?? "local";
}

/**
 * Cross-site request check for cookie-authenticated JSON endpoints. Browsers always send Origin on cross-site POSTs;
 * a missing Origin (same-origin fetch in some browsers, curl) falls back to Sec-Fetch-Site when present.
 */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin) {
    try { return !!host && new URL(origin).host === host; } catch { return false; }
  }
  const site = req.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}
