import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { canUseCopilot, deleteSession, getSession } from "@/lib/ai/copilot";

export const dynamic = "force-dynamic";
const ok = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** One of my sessions (only my own). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const s = ok(id) ? await getSession(v.user.id, id) : null;
  if (!s) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json({ ok: true, session: { id: s.id, title: s.title, messages: s.messages, updatedAt: s.updatedAt } });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false }, { status: 403 });
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: ok(id) && (await deleteSession(v.user.id, id)) });
}
