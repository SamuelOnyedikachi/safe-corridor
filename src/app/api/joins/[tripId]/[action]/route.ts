import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { allowShared } from "@/lib/rateLimit";
import { requestIp } from "@/lib/net";
import { confirmJoin, joinPing, leaveJoin, myJoinOffers, requestJoin } from "@/lib/tripJoins";

export const dynamic = "force-dynamic";

const At = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).nullable().optional();

/** join (needs to be within ~150 m of the bus or its park) · ping (position while the card is open) · confirm · leave. */
export async function POST(req: Request, { params }: { params: Promise<{ tripId: string; action: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const { tripId, action } = await params;
  if (!/^[0-9a-f-]{36}$/.test(tripId)) return json({ error: "Not found" }, 404);
  if (!(await allowShared(`join:${a.v.user.id}`, 30, 60_000))) return json({ error: "Slow down" }, 429);
  const body = await req.json().catch(() => ({}));
  const at = At.safeParse(body?.at);
  const u = a.v.user.id;
  if (action === "join") { const r = await requestJoin(u, tripId, at.success ? at.data ?? null : null, requestIp(req)); return json(r, "error" in r ? 400 : 200); }
  if (action === "ping") {
    if (!at.success || !at.data) return json({ error: "Invalid body" }, 400);
    await joinPing(u, tripId, at.data);
    return json({ offer: (await myJoinOffers(u)).find((o) => o.tripId === tripId) ?? null });
  }
  if (action === "confirm") { const r = await confirmJoin(u, tripId); return json(r, "error" in r ? 400 : 200); }
  if (action === "leave") { const r = await leaveJoin(u, tripId); return json(r, "error" in r ? 400 : 200); }
  return json({ error: "Not found" }, 404);
}
