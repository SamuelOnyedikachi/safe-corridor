import { NextResponse } from "next/server";
import { z } from "zod";
import { driverContext } from "@/lib/driver";
import { sameOrigin } from "@/lib/net";
import { processFix } from "@/lib/ingest";

const Body = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), speed: z.number().min(0).max(400).nullable().optional(), heading: z.number().min(0).max(360).nullable().optional(), at: z.coerce.date().optional() });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const ctx = await driverContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!ctx.trip) return NextResponse.json({ ok: true, trip: null });
  const json = await req.json().catch(() => null);
  // Offline queue (mobile app): { fixes: [...] } up to 200 queued fixes, oldest first.
  if (json && Array.isArray(json.fixes)) {
    const list = z.array(Body).max(200).safeParse(json.fixes);
    if (!list.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    const sorted = [...list.data].sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    let last: Awaited<ReturnType<typeof processFix>> | null = null;
    for (const f of sorted) last = await processFix(ctx.trip.vehicleId, { at: f.at ?? new Date(), lat: f.lat, lon: f.lon, speedKph: f.speed ?? null, heading: f.heading ?? null }, "phone");
    return NextResponse.json({ ok: true, accepted: sorted.length, ...(last ?? {}) });
  }
  const b = Body.safeParse(json);
  if (!b.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const r = await processFix(ctx.trip.vehicleId, { at: b.data.at ?? new Date(), lat: b.data.lat, lon: b.data.lon, speedKph: b.data.speed ?? null, heading: b.data.heading ?? null }, "phone");
  return NextResponse.json({ ok: true, ...r });
}
