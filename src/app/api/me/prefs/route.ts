import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { getPrefs, savePrefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

/** The signed-in user's preferences (theme follows the saved map style). Anonymous visitors keep theirs in localStorage only. */
export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, prefs: await getPrefs(v.user.id) });
}

export async function PATCH(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  return NextResponse.json({ ok: true, prefs: await savePrefs(v.user.id, body) });
}
