import type { Viewer } from "./auth";
import { homeFor } from "./permissions";
import { safeNext } from "./totp";

/** Installable role apps at their own URL (not linked from the homepage). Each has its own manifest, icon, scope and sign-in. */
export const APPS = {
  driver: { name: "Safe Corridor Driver", short: "SC Driver", color: "#1FA45B", roles: ["driver"], who: "Drivers", tabs: [["trip", "Trip"], ["messages", "Messages"], ["me", "Me"]] },
  agent: { name: "Safe Corridor Boarding", short: "SC Boarding", color: "#3B82F6", roles: ["park_clerk", "owner_admin"], who: "Boarding agents and park clerks", tabs: [["trips", "Trips"], ["scan", "Scan"], ["me", "Me"]] },
  passenger: { name: "Safe Corridor Passenger", short: "SC Passenger", color: "#F5B841", roles: [], who: "Passengers", tabs: [["tickets", "Tickets"], ["book", "Book"], ["sos", "SOS"], ["me", "Me"]] },
  agency: { name: "Safe Corridor Agency", short: "SC Agency", color: "#E5484D", roles: ["agency_officer"], who: "NSCDC, Police, FRSC and NEMA officers", tabs: [["alerts", "Alerts"], ["manifests", "Manifests"], ["me", "Me"]] },
  ambulance: { name: "Safe Corridor Ambulance", short: "SC Ambulance", color: "#F04438", roles: ["ambulance"], who: "Verified ambulance crews and dispatchers", tabs: [["jobs", "Jobs"], ["me", "Me"]] },
  park: { name: "Safe Corridor Park", short: "SC Park", color: "#8B5CF6", roles: ["park_manager", "park_clerk", "owner_admin"], who: "Destination park managers", tabs: [["arrivals", "Arrivals"], ["scan", "Scan out"], ["me", "Me"]] },
} as const;
export type AppSlug = keyof typeof APPS;
export const APP_SLUGS = Object.keys(APPS) as AppSlug[];
export const isAppSlug = (s: string): s is AppSlug => s in APPS;

/** Passenger app: passenger accounts and phone sessions. Staff and drivers are sent to their own app instead. */
export function canUseApp(v: Viewer | null, slug: AppSlug) {
  if (!v) return false;
  if (slug === "passenger") return !v.isSuperAdmin && ((v.user as { accountType?: string }).accountType === "passenger" || v.memberships.length === 0);
  if (v.isSuperAdmin && slug !== "driver") return true;
  const roles = APPS[slug].roles as readonly string[];
  return v.memberships.some((m) => roles.includes(m.role));
}

/** After sign-in: honour next= only when this viewer may open that path. */
export function safeRoleNext(next: unknown, v: Viewer): string {
  const dest = safeNext(next, "");
  if (!dest) return homeFor(v);
  const m = /^\/app\/(driver|passenger|park|agent|agency|ambulance)(\/|$|\?)/.exec(dest);
  if (m) return canUseApp(v, m[1] as AppSlug) ? dest : homeFor(v);
  if (!v.memberships.some((x) => x.role === "driver" || x.role === "ambulance") && (v.isSuperAdmin || v.memberships.some((x) => x.role !== "driver" && x.role !== "ambulance"))) {
    return dest;
  }
  // Drivers and ambulance crew stay in their apps unless the destination is account set-up.
  if (dest.startsWith("/account")) return dest;
  return homeFor(v);
}

export function appManifest(slug: AppSlug) {
  const a = APPS[slug];
  return {
    id: `/app/${slug}/`, name: a.name, short_name: a.short, description: `${a.name}: for ${a.who.toLowerCase()}.`,
    start_url: `/app/${slug}`, scope: `/app/${slug}`, display: "standalone", orientation: "portrait",
    background_color: "#0B1426", theme_color: "#0B1426",
    icons: [
      { src: `/icons/apps/${slug}-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `/icons/apps/${slug}-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `/icons/apps/${slug}-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

/** Per-app service worker: caches the app shell only (never API responses, manifests or personal data). */
export function appServiceWorker(slug: AppSlug) {
  return `// Safe Corridor ${slug} app service worker (scope /app/${slug})
const CACHE = "sc-app-${slug}-v1";
const SHELL = ["/app/${slug}", "/icons/apps/${slug}-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("sc-app-${slug}") && k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate" && u.pathname === "/app/${slug}") {
    e.respondWith(fetch(e.request).then((r) => { if (r.ok && !r.redirected) { const c = r.clone(); caches.open(CACHE).then((x) => x.put("/app/${slug}", c)); } return r; }).catch(() => caches.match("/app/${slug}")));
  } else if (u.pathname.startsWith("/_next/static/") || u.pathname.startsWith("/icons/")) {
    e.respondWith(caches.match(e.request).then((m) => m || fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; })));
  }
});
// Push: the server sends an empty, high-urgency push; we ask the app what it is (a ride request rings like a call).
self.addEventListener("push", (e) => {
  e.waitUntil(fetch("/api/push/latest", { credentials: "include", cache: "no-store" }).then((r) => r.ok ? r.json() : null).catch(() => null).then((n) => {
    const m = n && n.title ? n : { title: "Safe Corridor", body: "You have a new update.", url: "/", ring: false };
    return self.registration.showNotification(m.title, { body: m.body, tag: m.tag || "sc-update", renotify: true, requireInteraction: !!m.ring, vibrate: m.ring ? [800, 300, 800, 300, 800, 300, 800] : [200], icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: m.url || "/" } });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => { for (const w of ws) { if ("focus" in w) { w.navigate(url).catch(() => {}); return w.focus(); } } return self.clients.openWindow(url); }));
});
`;
}
