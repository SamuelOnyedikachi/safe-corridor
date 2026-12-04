import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { ackMessage, inboxFor, markRead, pendingAlerts, replyAsDriver, unreadFor } from "@/lib/messages";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await getActiveViewer();
  if (!v || !v.memberships.some((m) => m.role === "driver")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [rows, unread, alerts] = await Promise.all([inboxFor(v.user.id, 40), unreadFor(v.user.id), pendingAlerts(v.user.id)]);
  await markRead(v.user.id);
  return NextResponse.json({
    unread,
    alerts: alerts.map((m) => ({ id: m.id, body: m.body, at: m.createdAt.toISOString(), incidentId: m.incidentId })),
    messages: rows.map(({ m, fromName }) => ({
      id: m.id, body: m.body, at: m.createdAt.toISOString(), from: m.scope === "proximity" || m.scope === "zone" ? "Safe Corridor alert" : fromName, mine: m.fromUserId === v.user.id, read: !!m.readAt, threadId: m.threadId, ackRequired: m.ackRequired, ackedAt: m.ackedAt?.toISOString() ?? null,
    })),
  });
}

export async function POST(req: Request) {
  const v = await getActiveViewer();
  if (!v || !v.memberships.some((m) => m.role === "driver")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const j = await req.json().catch(() => ({})) as { body?: string; replyToId?: string; ack?: string };
  if (j.ack) {
    if (!/^[0-9a-f-]{36}$/.test(j.ack)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
    return NextResponse.json(await ackMessage(v.user.id, j.ack));
  }
  const r = await replyAsDriver(v.user.id, String(j.body ?? ""), j.replyToId ?? null);
  if ("error" in r && r.error) return NextResponse.json(r, { status: 400 });
  return NextResponse.json(r);
}
