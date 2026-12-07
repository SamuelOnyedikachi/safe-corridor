// Minimal service worker: offline shell for the driver app. Never caches API responses or manifests (personal data).
const CACHE = "sc-shell-v1";
const SHELL = ["/driver", "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate" && u.pathname === "/driver") {
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put("/driver", c)); return r; }).catch(() => caches.match("/driver")));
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
