import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { departureProblem } from "./verification";
import { getVerificationSettings } from "./settings";

/**
 * The release checks a park clerk's "Depart" runs, shared with the geofence auto-departure so the two never disagree:
 * at least one passenger, every passenger at the required verification level, and no blocking vehicle or driver documents.
 */
export async function departureGate(t: { id: string; tenantId: string; vehicleId: string; driverUserId: string | null }): Promise<{ error: string | null; pax: (typeof schema.passengers.$inferSelect)[] }> {
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, t.id));
  if (!pax.length) return { error: "Add passengers before departure.", pax };
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, t.tenantId));
  const vs = await getVerificationSettings();
  const low = pax.filter((p) => p.boardingStatus !== "no_show").map((p) => ({ p, why: departureProblem(vs, tenant?.settings?.minVerification, { checks: p.checks ?? {}, level: p.verificationLevel, hasNin: !!p.ninEnc, hasPhone: !!p.phoneEnc }) })).filter((x) => x.why);
  if (low.length) return { error: `${low.length} passenger(s) not ready: seat ${low[0].p.seatNo} ${low[0].why}${low.length > 1 ? ", …" : ""}.`, pax };
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, t.vehicleId));
  let driverDocs = null;
  if (t.driverUserId) {
    const [d] = await db.select({ d: schema.drivers, u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.userId, t.driverUserId));
    if (d) driverDocs = { name: d.u.displayName, licenseExpires: d.d.licenseExpires, ninVerified: d.d.ninVerified };
  }
  const { departureBlock } = await import("./compliance");
  const blocked = departureBlock(tenant?.settings, veh, driverDocs);
  return { error: blocked || null, pax };
}
