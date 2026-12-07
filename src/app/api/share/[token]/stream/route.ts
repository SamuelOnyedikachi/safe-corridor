import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { onLive } from "@/lib/bus";
import { familyLiveView, lookupFamilyLink } from "@/lib/familyLinks";
import { familyFrame } from "@/lib/familyStream";

export const dynamic = "force-dynamic";

const MAX_MS = 25 * 60_000; // the browser reconnects on its own; keeps each connection short-lived
const MIN_GAP = 1_500;

/**
 * Server-sent events for one family link: the trip's vehicle and passenger only. Each connection re-checks the token on every
 * update, so an expired or revoked link gets an `ended` event and the stream closes.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!allow(`share-stream:${await clientIp()}`, 30, 10 * 60_000)) return new Response("Too many requests.", { status: 429 });
  const first = await familyLiveView(token);
  if (!first) return new Response("Not found.", { status: 404 });
  const tripId = (await lookupFamilyLink(token))?.tripId ?? null; // legacy private shares have no link row: they follow every tick
  const enc = new TextEncoder();
  let off: (() => void) | undefined, ping: ReturnType<typeof setInterval> | undefined, recheck: ReturnType<typeof setInterval> | undefined, stop: ReturnType<typeof setTimeout> | undefined;
  let closed = false, last = 0, pending = false, lastJson = "";
  const stream = new ReadableStream({
    async start(ctrl) {
      const raw = (t: string) => { if (!closed) try { ctrl.enqueue(enc.encode(t)); } catch { closed = true; } };
      const send = (event: string, o: unknown) => raw(`event: ${event}\ndata: ${JSON.stringify(o)}\n\n`);
      const close = () => { if (closed) return; closed = true; off?.(); clearInterval(ping); clearInterval(recheck); clearTimeout(stop); try { ctrl.close(); } catch { /* closed */ } };
      const refresh = async (force = false) => {
        if (closed || pending) return;
        const now = Date.now();
        if (!force && now - last < MIN_GAP) return;
        pending = true; last = now;
        try {
          const s = await familyLiveView(token);
          if (!s) { send("ended", { reason: "expired" }); close(); return; }
          const frame = familyFrame(s as unknown as Record<string, unknown>);
          const json = JSON.stringify(frame);
          if (json !== lastJson) { lastJson = json; send("frame", frame); }
          if (frame.status === "arrived" || frame.status === "cancelled") { send("ended", { reason: frame.status }); close(); }
        } catch { /* try again on the next event */ } finally { pending = false; }
      };
      send("frame", familyFrame(first as unknown as Record<string, unknown>)); lastJson = JSON.stringify(familyFrame(first as unknown as Record<string, unknown>));
      off = await onLive((e) => {
        if (e.kind === "tick") { void refresh(); return; }
        if (e.kind !== "fix" && e.kind !== "trip" && e.kind !== "incident" && e.kind !== "zone") return;
        if (tripId && typeof e.tripId === "string" && e.tripId !== tripId) return;
        void refresh();
      });
      ping = setInterval(() => raw(`: ping\n\n`), 20_000);
      recheck = setInterval(() => void refresh(true), 15_000);
      stop = setTimeout(close, MAX_MS);
      req.signal.addEventListener("abort", close);
    },
    cancel() { closed = true; off?.(); clearInterval(ping); clearInterval(recheck); clearTimeout(stop); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
