import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import { allowShared } from "@/lib/rateLimit";
import { ingestPoints } from "@/lib/movement/server";

export const dynamic = "force-dynamic";

const P = z.object({
  at: z.number().int().positive(), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
  acc: z.number().min(0).max(10_000).nullable().optional(), speed: z.number().min(0).max(400).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(), motion: z.number().min(0).max(1000).nullable().optional(),
});
const Body = z.object({ points: z.array(P).min(1).max(300), source: z.enum(["web", "android", "ios"]).optional() });

/** Opt-in movement points (batched by the page or the app). Ignored unless location sharing is on for this account. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await allowShared(`mvpts:${v.user.id}`, 20, 60_000))) return NextResponse.json({ error: "Slow down" }, { status: 429 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const r = await ingestPoints(v.user.id, b.data.points, b.data.source ?? "web");
  return NextResponse.json({ ok: true, ...r }, { headers: { "cache-control": "no-store" } });
}
