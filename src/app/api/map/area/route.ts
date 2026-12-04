import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { requestIp, sameOrigin } from "@/lib/net";
import { allow } from "@/lib/rateLimit";
import { normalizeArea } from "@/lib/area/geometry";
import { queryArea } from "@/lib/area/query";

export const dynamic = "force-dynamic";

/** Everything inside a drawn area that this account may see (read-only). Body: { area: AreaInput }. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v || !isStaff(v)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!allow(`area:${v.user.id}`, 60, 60_000)) return NextResponse.json({ error: "Too many area queries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { area?: unknown } | null;
  const n = normalizeArea(b?.area);
  if (!n.ok) return NextResponse.json({ error: n.error }, { status: 400 });
  return NextResponse.json({ ok: true, result: await queryArea(v, n.area, { ip: requestIp(req) }) });
}
