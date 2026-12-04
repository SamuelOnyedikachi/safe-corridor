import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { canUseMessages, threadMessages, unreadFor } from "@/lib/messages";

export const dynamic = "force-dynamic";

/** One conversation (participants and operator staff only). Opening it marks my copies read. */
export async function GET(_: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params;
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(threadId)) return NextResponse.json({ ok: false }, { status: 404 });
  const t = await threadMessages(v, threadId);
  if (!t) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true, ...t, unread: await unreadFor(v.user.id) });
}
