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
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const r = await processFix(ctx.trip.vehicleId, { at: b.data.at ?? new Date(), lat: b.data.lat, lon: b.data.lon, speedKph: b.data.speed ?? null, heading: b.data.heading ?? null }, "phone");
  return NextResponse.json({ ok: true, ...r });
}
