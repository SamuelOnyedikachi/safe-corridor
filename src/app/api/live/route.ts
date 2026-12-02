import { getActiveViewer } from "@/lib/guard";

import { isStaff } from "@/lib/permissions";
import { liveSnapshot } from "@/lib/live";

export const dynamic = "force-dynamic";

/** Server-sent events: a fresh snapshot every 3 seconds. Plain HTTP, works through Coolify/Traefik without WebSocket config. */
export async function GET(req: Request) {
  const v = await getActiveViewer();
  if (!v || !isStaff(v)) return new Response("Unauthorized", { status: 401 });
  if (new URL(req.url).searchParams.get("once") === "1") return Response.json(await liveSnapshot(v));
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    async start(ctrl) {
      const push = async () => {
        try { ctrl.enqueue(enc.encode(`data: ${JSON.stringify(await liveSnapshot(v))}\n\n`)); }
        catch { ctrl.enqueue(enc.encode(`: error\n\n`)); }
      };
      await push();
      timer = setInterval(push, 3000);
      req.signal.addEventListener("abort", () => { clearInterval(timer); try { ctrl.close(); } catch { /* closed */ } });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
