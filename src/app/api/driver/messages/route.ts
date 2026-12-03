import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { inboxFor, markRead, replyAsDriver, unreadFor } from "@/lib/messages";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await getActiveViewer();
  if (!v || !v.memberships.some((m) => m.role === "driver")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [rows, unread] = await Promise.all([inboxFor(v.user.id, 40), unreadFor(v.user.id)]);
  await markRead(v.user.id);
  return NextResponse.json({
    unread,
    messages: rows.map(({ m, fromName }) => ({
      id: m.id, body: m.body, at: m.createdAt.toISOString(), from: fromName, mine: m.fromUserId === v.user.id, read: !!m.readAt, threadId: m.threadId,
    })),
  });
}

export async function POST(req: Request) {
  const v = await getActiveViewer();
  if (!v || !v.memberships.some((m) => m.role === "driver")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const j = await req.json().catch(() => ({})) as { body?: string; replyToId?: string };
  const r = await replyAsDriver(v.user.id, String(j.body ?? ""), j.replyToId ?? null);
  if ("error" in r && r.error) return NextResponse.json(r, { status: 400 });
  return NextResponse.json(r);
}
