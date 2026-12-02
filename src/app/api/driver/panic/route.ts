import { NextResponse } from "next/server";
import { z } from "zod";
import { driverContext } from "@/lib/driver";
import { sameOrigin } from "@/lib/net";
import { raiseIncident } from "@/lib/incidents";

const Body = z.object({ lat: z.number().min(-90).max(90).nullable().optional(), lon: z.number().min(-180).max(180).nullable().optional() });

/** Sent after the 10-second on-screen cancel window has passed. Silent: no sound or visible alarm in the vehicle. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const ctx = await driverContext();
  if (!ctx?.trip) return NextResponse.json({ error: "No active trip" }, { status: 400 });
  const b = Body.safeParse(await req.json().catch(() => ({})));
  const lat = (b.success ? b.data.lat : null) ?? ctx.trip.lastLat, lon = (b.success ? b.data.lon : null) ?? ctx.trip.lastLon;
  const { incident } = await raiseIncident({ tripId: ctx.trip.id, vehicleId: ctx.trip.vehicleId, tenantId: ctx.trip.tenantId, trigger: "panic", lat, lon, actorUserId: ctx.v.user.id, data: { source: "driver_app" } });
  return NextResponse.json({ ok: true, incidentId: incident.id });
}
