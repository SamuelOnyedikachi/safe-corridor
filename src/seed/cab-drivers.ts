/**
 * Synthetic cab drivers for Get a ride (no real people, no phone numbers, unusable passwords). Idempotent by seed key.
 * Run with `npm run db:seed:cabs`. Each driver has a verified licence, a vehicle and "Available for rides" on at a fixed
 * point, so the driver list and the 30 s cascade can be tried; they never accept on their own. Remove with --remove.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { db, schema, sql } from "@/db";

const OP = { slug: "sc-sample-city-cabs", name: "City Cabs" };
const DRIVERS: { key: string; name: string; plate: string; model: string; color: string; at: [number, number]; rating: [number, number] }[] = [
  { key: "cab-01", name: "Tunde Adeyemi", plate: "LND-101CB", model: "Toyota Corolla", color: "Silver", at: [3.3515, 6.6018], rating: [47, 10] },
  { key: "cab-02", name: "Chiamaka Okafor", plate: "LND-214CB", model: "Honda Accord", color: "Black", at: [3.3792, 6.5095], rating: [92, 20] },
  { key: "cab-03", name: "Ibrahim Musa", plate: "LND-327CB", model: "Toyota Camry", color: "Blue", at: [3.4219, 6.4281], rating: [23, 5] },
  { key: "cab-04", name: "Bisi Ogunleye", plate: "LND-438CB", model: "Kia Rio", color: "White", at: [3.4746, 6.4474], rating: [0, 0] },
  { key: "cab-05", name: "Emeka Nwosu", plate: "LND-549CB", model: "Toyota Sienna", color: "Grey", at: [3.3488, 6.4969], rating: [38, 8] },
  { key: "cab-06", name: "Halima Bello", plate: "ABJ-112CB", model: "Hyundai Elantra", color: "Red", at: [7.4913, 9.0579], rating: [45, 9] },
  { key: "cab-07", name: "Segun Afolabi", plate: "ABJ-223CB", model: "Toyota Corolla", color: "White", at: [7.4436, 9.0765], rating: [19, 4] },
];

export async function seedCabDrivers() {
  let [op] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, OP.slug));
  if (!op) [op] = await db.insert(schema.tenants).values({ name: OP.name, slug: OP.slug, type: "company", isDemo: true }).returning();
  const lic = `${new Date().getFullYear() + 2}-12-31`;
  for (const d of DRIVERS) {
    const username = `sc-sample-${d.key}`;
    let [u] = await db.select().from(schema.users).where(eq(schema.users.username, username));
    if (!u) [u] = await db.insert(schema.users).values({ username, displayName: d.name, passwordHash: "!", isDemo: true, accountType: "staff" }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId: op.id, role: "driver" }).onConflictDoNothing();
    await db.insert(schema.drivers).values({ userId: u.id, tenantId: op.id, licenseNo: `SYN-${d.key.toUpperCase()}`, licenseExpires: lic }).onConflictDoUpdate({ target: schema.drivers.userId, set: { licenseNo: `SYN-${d.key.toUpperCase()}`, licenseExpires: lic } });
    let [veh] = await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.tenantId, op.id), eq(schema.vehicles.plate, d.plate)));
    if (!veh) [veh] = await db.insert(schema.vehicles).values({ tenantId: op.id, plate: d.plate, kind: "car", model: d.model, color: d.color, seats: 4, seedKey: `cab:${d.key}` }).returning();
    const row = { tenantId: op.id, vehicleId: veh.id, available: true, availableSince: new Date(), lastLat: d.at[1], lastLon: d.at[0], lastAt: new Date(), ratingSum: d.rating[0], ratingCount: d.rating[1], seedKey: `cab:${d.key}`, updatedAt: new Date() };
    await db.insert(schema.rideDrivers).values({ userId: u.id, ...row }).onConflictDoUpdate({ target: schema.rideDrivers.userId, set: row });
  }
  console.log(`[sample] cab drivers: ${DRIVERS.length} available (${OP.name})`);
}

export async function removeCabDrivers() {
  const users = await db.select({ id: schema.users.id }).from(schema.users).where(like(schema.users.username, "sc-sample-cab-%"));
  if (users.length) await db.delete(schema.users).where(inArray(schema.users.id, users.map((u) => u.id)));
  await db.delete(schema.tenants).where(eq(schema.tenants.slug, OP.slug));
  console.log(`[sample] cab drivers removed (${users.length})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--remove")) await removeCabDrivers(); else await seedCabDrivers();
  await sql.end();
}
