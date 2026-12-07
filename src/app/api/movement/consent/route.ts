import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveViewer } from "@/lib/guard";
import { requestIp, sameOrigin } from "@/lib/net";
import { getConsent, setConsent } from "@/lib/movement/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ signedIn: false }, { status: 401 });
  const c = await getConsent(v.user.id);
  return NextResponse.json({ location: c.location, motion: c.motion, wifi: c.wifi, nearby: c.nearby }, { headers: { "cache-control": "no-store" } });
}

const Body = z.object({ location: z.boolean(), motion: z.boolean(), wifi: z.boolean().optional(), nearby: z.boolean().optional() });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const c = await setConsent(v.user.id, b.data, requestIp(req));
  return NextResponse.json({ ok: true, location: c.location, motion: c.motion, wifi: c.wifi, nearby: c.nearby });
}
