import { NextResponse } from "next/server";
import { and, desc, eq, gt } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { hmac, ticketToken } from "@/lib/crypto";

export const dynamic = "force-dynamic";

/** Passenger app: tickets matched by the account's phone. Each ticket carries its token for SOS (/api/ticket/sos). */
export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!v.user.phone) return NextResponse.json({ tickets: [] });
  const rows = await db.select({ p: schema.passengers, t: schema.trips, r: schema.routes }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .where(and(eq(schema.passengers.phoneHash, hmac(v.user.phone, "phone")), gt(schema.trips.scheduledAt, new Date(Date.now() - 14 * 86_400_000)))).orderBy(desc(schema.trips.scheduledAt)).limit(20);
  return NextResponse.json({ tickets: rows.map(({ p, t, r }) => ({ id: p.id, token: ticketToken(p.id), seat: p.seatNo, trip: t.code, status: t.status, origin: r.origin, destination: r.destination, scheduledAt: t.scheduledAt.toISOString(), boarded: !!p.boardedAt, arrived: !!p.disembarkedAt })) });
}
