import { getActiveViewer } from "@/lib/guard";
import { canUseMessages, unreadFor } from "@/lib/messages";
import { onLive } from "@/lib/bus";

export const dynamic = "force-dynamic";

/** Server-sent events for the messages badge (fallback when the /ws/messages WebSocket is not available). */
export async function GET(req: Request) {
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return new Response("Unauthorized", { status: 401 });
  const me = v.user.id;
  const enc = new TextEncoder();
  let off: (() => void) | undefined, ping: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (o: unknown) => { try { ctrl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`)); } catch { /* closed */ } };
      send({ type: "unread", unread: await unreadFor(me) });
      off = await onLive(async (e) => {
        if (e.kind !== "message") return;
        const to = Array.isArray(e.to) ? (e.to as string[]) : [];
        if (!to.includes(me) && e.from !== me) return;
        send({ type: "message", incoming: to.includes(me) && e.from !== me, threadId: e.threadId ?? null, unread: await unreadFor(me) });
      });
      ping = setInterval(() => { try { ctrl.enqueue(enc.encode(`: ping\n\n`)); } catch { /* closed */ } }, 25_000);
      req.signal.addEventListener("abort", () => { off?.(); clearInterval(ping); try { ctrl.close(); } catch { /* closed */ } });
    },
    cancel() { off?.(); clearInterval(ping); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
