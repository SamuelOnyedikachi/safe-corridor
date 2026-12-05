import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { askInSession, canUseCopilot, cleanReplay, copilotStatus, listSessions, suggestionsFor } from "@/lib/ai/copilot";
import { areaContextFor } from "@/lib/area/context";

export const dynamic = "force-dynamic";

/** Assistant status (on/off and why), my sessions and suggested questions for my role. */
export async function GET() {
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const [status, sessions] = await Promise.all([copilotStatus(), listSessions(v.user.id)]);
  return NextResponse.json({ ok: true, status, sessions, suggestions: suggestionsFor(v) });
}

/** Ask a question in a session (a new one when sessionId is missing). Read-only: the assistant never changes data. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !canUseCopilot(v)) return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { sessionId?: unknown; message?: unknown; area?: unknown; replay?: unknown } | null;
  const message = typeof b?.message === "string" ? b.message.trim() : "";
  if (!message || message.length > 1000) return NextResponse.json({ ok: false, error: "Write a question (up to 1000 characters)." }, { status: 400 });
  const status = await copilotStatus();
  if (!status.on) return NextResponse.json({ ok: false, off: true, error: status.reason }, { status: 503 });
  const sid = typeof b?.sessionId === "string" && /^[0-9a-f-]{36}$/i.test(b.sessionId) ? b.sessionId : null;
  // Optional map area (Query area → Ask AI): the chat is pinned to it and every computation is limited to it.
  // Optional map replay moment ({ at, from?, to? } ISO): "now" and "here" mean that moment; the area summary is computed for it.
  const replay = cleanReplay(b?.replay);
  let area = null;
  if (b?.area != null) { const a = await areaContextFor(v, b.area, replay?.at); if (!a.ok) return NextResponse.json({ ok: false, error: a.error }, { status: 400 }); area = a.area; }
  return NextResponse.json({ ok: true, ...(await askInSession(v, sid, message, area, replay)) });
}
