import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { checkTicketToken } from "@/lib/crypto";
import { raiseIncident } from "@/lib/incidents";

const Body = z.object({ pid: z.string().uuid(), t: z.string().min(10).max(64), lat: z.number().nullable().optional(), lon: z.number().nullable().optional() });

export async function POST(req: Request) {
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success || !checkTicketToken(b.data.pid, b.data.t)) return NextResponse.json({ error: "Invalid ticket" }, { status: 401 });
  const [row] = await db.select({ p: schema.passengers, trip: schema.trips }).from(schema.passengers).innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).where(eq(schema.passengers.id, b.data.pid));
  if (!row || row.trip.status !== "departed") return NextResponse.json({ error: "SOS works while your trip is on the road" }, { status: 400 });
  const { incident } = await raiseIncident({
    tripId: row.trip.id, vehicleId: row.trip.vehicleId, tenantId: row.trip.tenantId, trigger: "passenger_panic", silent: true,
    lat: b.data.lat ?? row.trip.lastLat, lon: b.data.lon ?? row.trip.lastLon, data: { seat: row.p.seatNo, phoneLocation: b.data.lat != null },
  });
  return NextResponse.json({ ok: true, ref: incident.id.slice(0, 8).toUpperCase() });
}
