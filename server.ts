/**
 * Production server: Next.js plus a WebSocket endpoint (/ws/live) on the same port, so Coolify/Traefik needs no extra
 * route. Live events arrive over Redis pub/sub (REDIS_URL) or, without Redis, from this process; each socket gets a
 * fresh, scope-checked snapshot (the same liveSnapshot() /api/live sends). SSE at /api/live stays as the fallback.
 * Run with `npm start` (tsx server.ts). `npm run start:next` serves Next alone, without WebSockets.
 */
import { createServer, type IncomingMessage } from "http";
import next from "next";
import { WebSocketServer, type WebSocket } from "ws";
import type { Viewer } from "./src/lib/auth";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
const dev = process.env.NODE_ENV !== "production";
const app = next({ dev, hostname: host, port });
const handle = app.getRequestHandler();
const MAX_PER_USER = 6;

// App modules are loaded only after app.prepare(): they import next/headers, which needs the AsyncLocalStorage that
// Next installs while preparing. Importing them at the top crashes with "AsyncLocalStorage accessed in runtime where it is not available".
await app.prepare();
const { COOKIE, bearerFrom, viewerFromToken } = await import("./src/lib/auth");
const { activeOnly } = await import("./src/lib/guard");
const { isStaff } = await import("./src/lib/permissions");
const { liveFrame, invalidateLive, routesFrame } = await import("./src/lib/live");
const { onLive } = await import("./src/lib/bus");
const { redisConfigured } = await import("./src/lib/redis");
const { canUseMessages, unreadFor } = await import("./src/lib/messages");

function cookieToken(req: IncomingMessage) {
  const c = req.headers.cookie ?? "";
  for (const part of c.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** Cookie auth only from our own origin (blocks cross-site WebSocket hijacking); bearer tokens for the mobile app. */
async function wsViewer(req: IncomingMessage): Promise<Viewer | null> {
  const bearer = bearerFrom(req.headers.authorization);
  let token = bearer;
  if (!token) {
    const origin = req.headers.origin;
    const hostHdr = req.headers["x-forwarded-host"] ?? req.headers.host;
    if (origin) { try { if (new URL(origin).host !== String(hostHdr).split(",")[0].trim()) return null; } catch { return null; } }
    token = cookieToken(req);
  }
  const v = await activeOnly(await viewerFromToken(token));
  return v && isStaff(v) ? v : null;
}

const perUser = new Map<string, number>();
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const server = createServer((req, res) => handle(req, res));
const upgradeNext = (app as unknown as { getUpgradeHandler?: () => (req: IncomingMessage, sock: unknown, head: Buffer) => void }).getUpgradeHandler?.();

server.on("upgrade", async (req, socket, head) => {
  const pathname = new URL(req.url ?? "/", "http://local").pathname;
  if (pathname === "/ws/messages") {
    const mv = await messagesViewer(req).catch(() => null);
    if (!mv) { socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
    if ((perUser.get(mv.user.id) ?? 0) >= MAX_PER_USER * 2) { socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => serveMessages(ws, mv, req));
    return;
  }
  if (pathname !== "/ws/live") { if (upgradeNext) return upgradeNext(req, socket, head); socket.destroy(); return; }
  const v = await wsViewer(req).catch(() => null);
  if (!v) { socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
  if ((perUser.get(v.user.id) ?? 0) >= MAX_PER_USER) { socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => serve(ws, v, req));
});

async function serve(ws: WebSocket, v: Viewer, req: IncomingMessage) {
  perUser.set(v.user.id, (perUser.get(v.user.id) ?? 0) + 1);
  let busy = false, again = false, closed = false, lastPush = 0;
  const sentRoutes = new Map<string, string>();
  const push = async () => {
    if (closed) return;
    if (busy) { again = true; return; }
    busy = true; lastPush = Date.now();
    try {
      // One snapshot is built per visibility scope and shared by every socket in it. Route lines go out once per connection.
      const f = await liveFrame(v);
      const need = f.routes.filter(([id, ver]) => sentRoutes.get(id) !== ver);
      if (need.length) { ws.send(await routesFrame(need.map(([id]) => id))); for (const [id, ver] of need) sentRoutes.set(id, ver); }
      ws.send(f.json);
    } catch { /* socket gone */ }
    busy = false;
    if (again) { again = false; setTimeout(push, 250); }
  };
  let debounce: ReturnType<typeof setTimeout> | undefined;
  const off = await onLive(() => { invalidateLive(); clearTimeout(debounce); debounce = setTimeout(push, 400); });
  // Safety net: periodic refresh (countdowns, stale signals); faster when there is no Redis to carry worker events.
  // Skipped when an event already pushed a snapshot a moment ago, so a busy room does not build every snapshot twice.
  const every = redisConfigured() ? 10_000 : 3_000;
  const timer = setInterval(() => { if (Date.now() - lastPush >= every * 0.9) void push(); }, every);
  // Re-check the session every minute so a revoked or suspended account is cut off.
  const recheck = setInterval(async () => {
    const t = bearerFrom(req.headers.authorization) ?? cookieToken(req);
    const still = await activeOnly(await viewerFromToken(t)).catch(() => null);
    if (!still) ws.close(4401, "session ended");
  }, 60_000);
  const ping = setInterval(() => { try { ws.ping(); } catch { /* ignore */ } }, 25_000);
  ws.on("close", () => {
    closed = true; off(); clearInterval(timer); clearInterval(recheck); clearInterval(ping); clearTimeout(debounce);
    const n = (perUser.get(v.user.id) ?? 1) - 1; if (n <= 0) perUser.delete(v.user.id); else perUser.set(v.user.id, n);
  });
  ws.on("message", () => { /* client messages are ignored; this is a one-way feed */ });
  push();
}

/** Messages badge feed: same origin rules as /ws/live, but drivers may connect too (they have an inbox). */
async function messagesViewer(req: IncomingMessage): Promise<Viewer | null> {
  const bearer = bearerFrom(req.headers.authorization);
  let token = bearer;
  if (!token) {
    const origin = req.headers.origin;
    const hostHdr = req.headers["x-forwarded-host"] ?? req.headers.host;
    if (origin) { try { if (new URL(origin).host !== String(hostHdr).split(",")[0].trim()) return null; } catch { return null; } }
    token = cookieToken(req);
  }
  const v = await activeOnly(await viewerFromToken(token));
  return v && canUseMessages(v) ? v : null;
}

async function serveMessages(ws: WebSocket, v: Viewer, req: IncomingMessage) {
  perUser.set(v.user.id, (perUser.get(v.user.id) ?? 0) + 1);
  const me = v.user.id;
  const send = (o: unknown) => { try { ws.send(JSON.stringify(o)); } catch { /* gone */ } };
  const off = await onLive(async (e) => {
    if (e.kind !== "message") return;
    const to = Array.isArray(e.to) ? (e.to as string[]) : [];
    if (!to.includes(me) && e.from !== me) return;
    send({ type: "message", incoming: to.includes(me) && e.from !== me, threadId: e.threadId ?? null, unread: await unreadFor(me) });
  });
  const recheck = setInterval(async () => {
    const t = bearerFrom(req.headers.authorization) ?? cookieToken(req);
    const still = await activeOnly(await viewerFromToken(t)).catch(() => null);
    if (!still) ws.close(4401, "session ended");
  }, 60_000);
  const ping = setInterval(() => { try { ws.ping(); } catch { /* ignore */ } }, 25_000);
  ws.on("close", () => {
    off(); clearInterval(recheck); clearInterval(ping);
    const n = (perUser.get(me) ?? 1) - 1; if (n <= 0) perUser.delete(me); else perUser.set(me, n);
  });
  ws.on("message", () => { /* one-way feed */ });
  send({ type: "unread", unread: await unreadFor(me) });
}

const { logReadiness } = await import("./src/lib/ready");
logReadiness("server");
server.listen(port, host, () => console.log(`[server] http://${host}:${port}  ws:/ws/live,/ws/messages  redis=${redisConfigured() ? "on" : "off"}`));
