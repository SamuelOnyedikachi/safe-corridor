import { NextResponse } from "next/server";
import { z } from "zod";
import { driverContext } from "@/lib/driver";
import { processFix } from "@/lib/ingest";

const Body = z.object({ lat: z.number(), lon: z.number(), speed: z.number().nullable().optional(), heading: z.number().nullable().optional(), at: z.coerce.date().optional() });

export async function POST(req: Request) {
  const ctx = await driverContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!ctx.trip) return NextResponse.json({ ok: true, trip: null });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const r = await processFix(ctx.trip.vehicleId, { at: b.data.at ?? new Date(), lat: b.data.lat, lon: b.data.lon, speedKph: b.data.speed ?? null, heading: b.data.heading ?? null }, "phone");
  return NextResponse.json({ ok: true, ...r });
}
