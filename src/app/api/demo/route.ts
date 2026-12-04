import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";
import { clientIp } from "@/lib/auth";
import { switchSimulation } from "@/lib/demo";
import { audit } from "@/lib/audit";
import { sameOrigin } from "@/lib/net";
import { invalidateFeed } from "@/lib/liveMap";

export const dynamic = "force-dynamic";

/** Super admin only: turn the simulation on or off (the settings page uses a server action; this stays for scripts). Every simulation row is flagged, so removal never touches real data. */
export async function POST(req: Request) {
  const v = await getActiveViewer();
  if (!v?.isSuperAdmin) return NextResponse.json({ error: "Only a super admin can change the simulation" }, { status: 403 });
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { action?: string };
  if (body.action !== "add" && body.action !== "remove") return NextResponse.json({ error: "action must be add or remove" }, { status: 400 });
  try {
    const r = await switchSimulation(body.action === "add");
    if (r.changed) await audit(v.user.id, body.action === "add" ? "demo_add" : "demo_remove", "demo", null, JSON.stringify(r.result), await clientIp());
    invalidateFeed();
    return NextResponse.json({ ok: true, demo: r.status.on, status: r.status, result: r.result });
  } catch (e) {
    if (e instanceof Error && /Another simulation/.test(e.message)) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("[simulation]", e);
    return NextResponse.json({ error: "Simulation change failed. See server logs." }, { status: 500 });
  }
}
