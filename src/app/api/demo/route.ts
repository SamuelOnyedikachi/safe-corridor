import { NextResponse } from "next/server";
import { getViewer, clientIp } from "@/lib/auth";
import { addDemo, demoActive, removeDemo } from "@/lib/demo";
import { audit } from "@/lib/audit";
import { invalidateFeed } from "@/lib/liveMap";

export const dynamic = "force-dynamic";

let busy = false;

/** Super admin only: add or remove the demo activity. Every demo row is flagged, so removal never touches real data. */
export async function POST(req: Request) {
  const v = await getViewer();
  if (!v?.isSuperAdmin) return NextResponse.json({ error: "Only a super admin can change demo data" }, { status: 403 });
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin && host && new URL(origin).host !== host) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { action?: string };
  if (body.action !== "add" && body.action !== "remove") return NextResponse.json({ error: "action must be add or remove" }, { status: 400 });
  if (busy) return NextResponse.json({ error: "Another demo change is running" }, { status: 409 });
  busy = true;
  try {
    const result = body.action === "add" ? await addDemo() : await removeDemo();
    await audit(v.user.id, body.action === "add" ? "demo_add" : "demo_remove", "demo", null, JSON.stringify(result), await clientIp());
    invalidateFeed();
    return NextResponse.json({ ok: true, demo: await demoActive(), result });
  } catch (e) {
    console.error("[demo]", e);
    return NextResponse.json({ error: "Demo change failed. See server logs." }, { status: 500 });
  } finally { busy = false; }
}
