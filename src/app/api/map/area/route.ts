import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { requestIp, sameOrigin } from "@/lib/net";
import { allow } from "@/lib/rateLimit";
import { normalizeArea } from "@/lib/area/geometry";
import { queryArea } from "@/lib/area/query";
import { resolveOverlay } from "@/lib/area/overlays";
import { isOverlayType } from "@/lib/area/overlayShapes";
import { queryAreaAt } from "@/lib/replay/query";

export const dynamic = "force-dynamic";

/**
 * Everything inside an area that this account may see (read-only). Body: { area: AreaInput } for a drawn shape, or
 * { overlay: { type, id } } for a map overlay (geofence, advisory, risk zone, hotspot, corridor, park, district): its real
 * geometry is loaded here, with the viewer's access, and returned as result.area.input for drawing and for the AI chat.
 * Add { at: ISO } to ask about a past moment (map replay).
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !isStaff(v)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!allow(`area:${v.user.id}`, 60, 60_000)) return NextResponse.json({ error: "Too many area queries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { area?: unknown; overlay?: { type?: unknown; id?: unknown }; at?: unknown } | null;
  let raw: unknown = b?.area;
  if (b?.overlay) {
    const { type, id } = b.overlay;
    if (!isOverlayType(type) || typeof id !== "string" || id.length > 120) return NextResponse.json({ error: "Unknown map overlay." }, { status: 400 });
    const r = await resolveOverlay(v, { type, id });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    raw = r.input;
  }
  const n = normalizeArea(raw);
  if (!n.ok) return NextResponse.json({ error: n.error }, { status: 400 });
  // Map replay: { at: ISO } asks what was inside the area at that moment (no passenger lists).
  if (typeof b?.at === "string" && b.at.length < 40) {
    const at = Date.parse(b.at);
    if (!Number.isFinite(at)) return NextResponse.json({ error: "Bad replay time." }, { status: 400 });
    return NextResponse.json({ ok: true, result: await queryAreaAt(v, n.area, at) });
  }
  return NextResponse.json({ ok: true, result: await queryArea(v, n.area, { ip: requestIp(req) }) });
}
