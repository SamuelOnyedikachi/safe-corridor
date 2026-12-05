import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { allow } from "@/lib/rateLimit";
import { listOverlays } from "@/lib/area/overlays";

export const dynamic = "force-dynamic";

/** Map overlays (geofences, advisories, risk zones, hotspots, route corridors, parks, districts) to use as a Query area. ?q= searches by name. */
export async function GET(req: Request) {
  const v = await getActiveViewer();
  if (!v || !isStaff(v)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!allow(`area-ov:${v.user.id}`, 120, 60_000)) return NextResponse.json({ error: "Too many searches. Wait a minute." }, { status: 429 });
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return NextResponse.json({ ok: true, overlays: await listOverlays(v, q) });
}
