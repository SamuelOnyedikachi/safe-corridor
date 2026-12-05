/**
 * Government trips sample (called by `npm run db:seed:demo`; fictional people, plates and convoys):
 *  - the "Government trips" group with its convoy admin (govadmin.sc), convoy desk (govdesk.sc) and two drivers;
 *  - three official cars, an Abuja → Lokoja route on the real road, one convoy on the move (two cars, live track) and
 *    one planned for tomorrow morning.
 * Idempotent: route, vehicles and convoys are found by seed_key and updated in place.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { bearing, haversineM, pathLengthM, pointAlong, type LngLat } from "@/lib/geo";
import { TOWNS } from "@/lib/towns";
import { createConvoy, setConvoyStatus } from "@/lib/convoys";
import { lagosDate, lagosDateTime } from "@/lib/schedules";
import ROUTES from "@/lib/demo/routes.json";

const CARS = [
  { key: "gov-car-1", plate: "FG-482-A11", model: "Toyota Land Cruiser" },
  { key: "gov-car-2", plate: "FG-483-A11", model: "Toyota Land Cruiser" },
  { key: "gov-car-3", plate: "FG-517-A11", model: "Toyota Hilux" },
];

export async function seedDemoGov(tenantId: string, users: { d1: string; d2: string; admin: string }) {
  const full = (ROUTES as unknown as { stops: string[]; path: LngLat[] }[]).find((r) => r.stops.join(">") === "Abuja>Lokoja>Okene>Auchi>Benin City")!.path;
  const lok = TOWNS.find((t) => t.name === "Lokoja")!.at as LngLat;
  let cut = 0, best = Infinity;
  full.forEach((p, i) => { const d = haversineM(p, lok); if (d < best) { best = d; cut = i; } });
  const path = full.slice(0, cut + 1);

  const [rHit] = await db.select().from(schema.routes).where(eq(schema.routes.seedKey, "gov-route-abuja-lokoja"));
  const rVals = { seedKey: "gov-route-abuja-lokoja", tenantId, name: "Abuja – Lokoja (official)", origin: "Abuja", destination: "Lokoja", path, bufferM: 2500, expectedMinutes: 190, fareKobo: 0, source: "waypoints", active: true };
  const routeId = rHit ? (await db.update(schema.routes).set(rVals).where(eq(schema.routes.id, rHit.id)).returning())[0].id : (await db.insert(schema.routes).values(rVals).returning())[0].id;

  const y = new Date().getFullYear() + 1;
  const ids: string[] = [];
  for (const c of CARS) {
    const [hit] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.seedKey, c.key));
    if (hit) { await db.update(schema.vehicles).set({ plate: c.plate, model: c.model, tenantId, active: true }).where(eq(schema.vehicles.id, hit.id)); ids.push(hit.id); continue; }
    ids.push((await db.insert(schema.vehicles).values({ seedKey: c.key, tenantId, plate: c.plate, model: c.model, seats: 5, kind: "car", color: "Black", year: y - 2, insuranceExpires: `${y}-12-31`, roadworthinessExpires: `${y}-12-31` }).returning())[0].id);
  }

  const now = Date.now();
  // On the move: two cars, about 35% of the way to Lokoja. Kept moving on re-runs; replaced once it would have arrived.
  let [moving] = await db.select().from(schema.convoys).where(eq(schema.convoys.seedKey, "gov-convoy-moving"));
  if (moving && (moving.status !== "moving" || (moving.departedAt && now - moving.departedAt.getTime() > 150 * 60_000))) {
    if (moving.status === "moving") await setConvoyStatus(moving.id, "arrived");
    await db.update(schema.convoys).set({ seedKey: `gov-convoy-moving-ended-${moving.id.slice(0, 8)}` }).where(eq(schema.convoys.id, moving.id));
    moving = undefined as never;
  }
  if (!moving) {
    await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "convoy" }).where(and(inArray(schema.trips.vehicleId, ids.slice(0, 2)), eq(schema.trips.status, "departed")));
    const r = await createConvoy({ tenantId, name: "Ministerial inspection visit, Lokoja", routeId, vehicleIds: ids.slice(0, 2), scheduledAt: new Date(now - 70 * 60_000), notes: "Two cars; lead car FG-482-A11.", seedKey: "gov-convoy-moving", drivers: { [ids[0]]: users.d1, [ids[1]]: users.d2 } }, users.admin);
    if ("error" in r) throw new Error(`[demo-gov] ${r.error}`);
    await setConvoyStatus(r.id, "moving", new Date(now - 65 * 60_000));
    [moving] = await db.select().from(schema.convoys).where(eq(schema.convoys.id, r.id));
  }
  const trips = await db.select().from(schema.trips).where(eq(schema.trips.convoyId, moving.id));
  const len = pathLengthM(path);
  for (const [i, t] of trips.entries()) {
    const progress = 0.35 - (i * 400) / len; // the second car about 400 m behind
    const pos = pointAlong(path, progress), next = pointAlong(path, Math.min(1, progress + 0.005));
    await db.update(schema.trips).set({ lastLat: pos[1], lastLon: pos[0], lastHeading: bearing(pos, next), lastSpeedKph: 86, lastFixAt: new Date(), progress, offRouteM: 20 }).where(eq(schema.trips.id, t.id));
    const have = await db.select({ id: schema.positions.id }).from(schema.positions).where(eq(schema.positions.tripId, t.id)).limit(1);
    if (!have.length) {
      const dep = t.departedAt ?? new Date(now - 65 * 60_000), pts = [];
      for (let k = 0; k <= 12; k++) { const p = pointAlong(path, (progress * k) / 12); pts.push({ vehicleId: t.vehicleId, tripId: t.id, at: new Date(dep.getTime() + ((now - dep.getTime()) * k) / 12), lat: p[1], lon: p[0], speedKph: 84, heading: bearing(pos, next), source: "phone" }); }
      await db.insert(schema.positions).values(pts);
    }
  }

  // Planned: tomorrow 07:30 WAT, all three cars.
  const tomorrow = lagosDate(new Date(now + 86_400_000));
  const [planned] = await db.select().from(schema.convoys).where(eq(schema.convoys.seedKey, "gov-convoy-planned"));
  if (planned && planned.status === "planned") await db.update(schema.convoys).set({ scheduledAt: lagosDateTime(tomorrow, "07:30") }).where(eq(schema.convoys.id, planned.id));
  if (planned && planned.status === "planned") await db.update(schema.trips).set({ scheduledAt: lagosDateTime(tomorrow, "07:30") }).where(eq(schema.trips.convoyId, planned.id));
  let plannedCode: string | undefined = planned?.code;
  if (!planned) {
    const r = await createConvoy({ tenantId, name: "Road safety review, Abuja – Lokoja", routeId, vehicleIds: [ids[2]], scheduledAt: lagosDateTime(tomorrow, "07:30"), seedKey: "gov-convoy-planned" }, users.admin);
    plannedCode = "error" in r ? undefined : r.code;
  }
  return { moving: moving.code, planned: plannedCode ?? "none" };
}
