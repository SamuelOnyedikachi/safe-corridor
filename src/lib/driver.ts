import { getActiveViewer } from "@/lib/guard";
import { db, schema } from "@/db";
import { and, eq, inArray } from "drizzle-orm";


export async function driverContext() {
  const v = await getActiveViewer();
  if (!v || !v.memberships.some((m) => m.role === "driver")) return null;
  const [trip] = await db.select().from(schema.trips)
    .where(and(eq(schema.trips.driverUserId, v.user.id), inArray(schema.trips.status, ["scheduled", "boarding", "departed"]))).orderBy(schema.trips.scheduledAt).limit(1);
  const [driver] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, v.user.id));
  return { v, trip: trip ?? null, driver: driver ?? null };
}
