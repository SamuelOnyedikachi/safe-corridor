import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { canUseCopilot, cleanReplay, createSession } from "@/lib/ai/copilot";
import { areaContextFor } from "@/lib/area/context";

export const dynamic = "force-dynamic";

/** Start a new session: empty, or pinned to a map area (body { area }) for Query area → Open in AI chat. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { area?: unknown; replay?: unknown } | null;
  let area = null;
  if (b?.area != null) { const a = await areaContextFor(v, b.area, cleanReplay(b.replay)?.at); if (!a.ok) return NextResponse.json({ ok: false, error: a.error }, { status: 400 }); area = a.area; }
  const s = await createSession(v.user.id, area);
  return NextResponse.json({ ok: true, session: { id: s.id, title: s.title, updatedAt: s.updatedAt } });
}
