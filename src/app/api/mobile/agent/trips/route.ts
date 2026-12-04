import { NextResponse } from "next/server";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const tenants = v.isSuperAdmin ? null : tenantIdsWith(v, ["park_clerk", "owner_admin"]);
  if (tenants && !tenants.length) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const rows = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, seats: schema.vehicles.seats, n: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id})` })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(inArray(schema.trips.status, ["scheduled", "boarding", "departed"]), gt(schema.trips.scheduledAt, new Date(Date.now() - 18 * 3_600_000)), tenants ? inArray(schema.trips.tenantId, tenants) : undefined))
    .orderBy(asc(schema.trips.scheduledAt)).limit(60);
  return NextResponse.json({ trips: rows.map(({ t, r, plate, seats, n }) => ({ id: t.id, code: t.code, status: t.status, origin: r.origin, destination: r.destination, plate, seats, passengers: n, scheduledAt: t.scheduledAt.toISOString(), manifestClosed: !!t.manifestClosedAt })) });
}
