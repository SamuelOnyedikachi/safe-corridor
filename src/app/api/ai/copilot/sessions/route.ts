import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { canUseCopilot, createSession } from "@/lib/ai/copilot";

export const dynamic = "force-dynamic";

/** Start a new, empty session. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const s = await createSession(v.user.id);
  return NextResponse.json({ ok: true, session: { id: s.id, title: s.title, updatedAt: s.updatedAt } });
}
