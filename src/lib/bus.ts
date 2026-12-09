import { EventEmitter } from "events";
import { redis, redisSubscriber } from "./redis";

/**
 * Live-update bus. publishLive() is called when something on the live map changes (a fix, a new incident, a departure).
 * With Redis the event reaches every web container and the WebSocket server; without it, only this process.
 */
export const LIVE_CHANNEL = "sc:live";
const g = globalThis as unknown as { __bus?: EventEmitter; __busSub?: boolean };
const local = (g.__bus ??= new EventEmitter().setMaxListeners(1000));

export type LiveEvent = { kind: "fix" | "incident" | "trip" | "message" | "tick" | "report" | "movement" | "zone" | "watch"; at: number; [k: string]: unknown };

export async function publishLive(kind: LiveEvent["kind"], data: Record<string, unknown> = {}) {
  const ev: LiveEvent = { ...data, kind, at: Date.now() };
  const c = await redis();
  if (c) { try { await c.publish(LIVE_CHANNEL, JSON.stringify(ev)); return; } catch { /* fall through */ } }
  local.emit("live", ev);
}

/** Subscribe to live events (Redis when configured, otherwise in-process). Returns an unsubscribe function. */
export async function onLive(cb: (e: LiveEvent) => void): Promise<() => void> {
  local.on("live", cb);
  if (!g.__busSub) {
    const s = await redisSubscriber();
    if (s) {
      g.__busSub = true; // set before awaiting so concurrent callers do not add a second message handler
      s.on("message", (_ch: string, msg: string) => { try { local.emit("live", JSON.parse(msg)); } catch { /* ignore */ } });
      // Not awaited: the subscriber queues SUBSCRIBE until Redis is reachable; local events keep flowing meanwhile.
      s.subscribe(LIVE_CHANNEL).catch((e) => console.warn(`[bus] redis subscribe failed: ${(e as Error).message}`));
    }
  }
  return () => { local.off("live", cb); };
}
