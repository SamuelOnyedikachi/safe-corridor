/**
 * Government trips sample (called by `npm run db:seed:demo`; fictional people, plates and convoys):
 *  - the "Government trips" group with its convoy admin (govadmin.sc), convoy desk (govdesk.sc) and two drivers;
 *  - three official cars, an Abuja → Lokoja route on the real road, one convoy on the move (two cars, live track) and
 *    one planned for tomorrow morning;
 *  - on FRSC critical corridors: a two-car convoy on Abuja – Kaduna – Kano, one car on Sagamu – Mowe – Lagos, and a
 *    planned Okene – Ogori – Isua – Owo run (routes follow the corridor roads).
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
  { key: "gov-car-4", plate: "FG-528-A11", model: "Toyota Land Cruiser" },
  { key: "gov-car-5", plate: "FG-529-A11", model: "Toyota Land Cruiser Prado" },
  { key: "gov-car-6", plate: "FG-611-A11", model: "Toyota Hilux" },
  { key: "gov-car-7", plate: "FG-612-A11", model: "Lexus LX 570" },
];

/** Convoys on FRSC critical corridors (cars are indexes into CARS). */
const CORRIDOR_CONVOYS = [
  { key: "gov-convoy-frsc-06", corridor: "frsc-06", name: "Federal works inspection, Abuja – Kano", cars: [3, 4], drivers: ["d3", "d4"] as const, progress: 0.42, minutes: 330, notes: "Two cars; lead car FG-528-A11." },
  { key: "gov-convoy-frsc-11", corridor: "frsc-11", name: "Port logistics review, Sagamu – Lagos", cars: [5], drivers: [] as const, progress: 0.55, minutes: 95, notes: "One car." },
  { key: "gov-convoy-frsc-07", corridor: "frsc-07", name: "Road condition survey, Okene – Owo", cars: [6], drivers: [] as const, planned: "09:00", minutes: 150, notes: "Planned for tomorrow." },
] as const;

export async function seedDemoGov(tenantId: string, users: { d1: string; d2: string; d3?: string; d4?: string; admin: string }) {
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
  const corridor: string[] = [];
  for (const c of CORRIDOR_CONVOYS) {
    const r = await seedCorridorConvoy(tenantId, c, ids, users, now).catch((e) => { console.error(`[demo-gov] ${c.key}`, e); return null; });
    if (r) corridor.push(r);
  }
  return { moving: moving.code, planned: plannedCode ?? "none", corridor };
}

type CC = (typeof CORRIDOR_CONVOYS)[number];
async function seedCorridorConvoy(tenantId: string, c: CC, ids: string[], users: Record<string, string | undefined>, now: number): Promise<string> {
  const { frscCorridor } = await import("@/lib/frsc/corridors");
  const cor = frscCorridor(c.corridor)!;
  const path = cor.path;
  const rKey = `gov-route-${c.corridor}`;
  const [rHit] = await db.select().from(schema.routes).where(eq(schema.routes.seedKey, rKey));
  const rVals = { seedKey: rKey, tenantId, name: `${cor.name} (official)`, origin: cor.towns[0], destination: cor.towns[cor.towns.length - 1], path, bufferM: 2500, expectedMinutes: c.minutes, fareKobo: 0, source: "waypoints", active: true };
  const routeId = rHit ? (await db.update(schema.routes).set(rVals).where(eq(schema.routes.id, rHit.id)).returning())[0].id : (await db.insert(schema.routes).values(rVals).returning())[0].id;
  const vehicleIds = c.cars.map((i) => ids[i]);
  const drivers = Object.fromEntries(c.drivers.map((d, k) => [vehicleIds[k], users[d]]).filter(([, u]) => !!u)) as Record<string, string>;
  let [cv] = await db.select().from(schema.convoys).where(eq(schema.convoys.seedKey, c.key));
  if ("planned" in c) {
    const when = lagosDateTime(lagosDate(new Date(now + 86_400_000)), c.planned);
    if (cv && cv.status === "planned") { await db.update(schema.convoys).set({ scheduledAt: when }).where(eq(schema.convoys.id, cv.id)); await db.update(schema.trips).set({ scheduledAt: when }).where(eq(schema.trips.convoyId, cv.id)); return `${cv.code} planned`; }
    if (cv) return `${cv.code} ${cv.status}`;
    const r = await createConvoy({ tenantId, name: c.name, routeId, vehicleIds, scheduledAt: when, notes: c.notes, seedKey: c.key }, users.admin ?? null);
    return "error" in r ? `none (${r.error})` : `${r.code} planned`;
  }
  // Moving: kept on the road on re-runs; replaced once it would have arrived.
  if (cv && (cv.status !== "moving" || (cv.departedAt && now - cv.departedAt.getTime() > c.minutes * 60_000))) {
    if (cv.status === "moving") await setConvoyStatus(cv.id, "arrived");
    await db.update(schema.convoys).set({ seedKey: `${c.key}-ended-${cv.id.slice(0, 8)}` }).where(eq(schema.convoys.id, cv.id));
    cv = undefined as never;
  }
  const depMin = Math.round(c.minutes * c.progress);
  if (!cv) {
    await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "convoy" }).where(and(inArray(schema.trips.vehicleId, vehicleIds), eq(schema.trips.status, "departed")));
    const r = await createConvoy({ tenantId, name: c.name, routeId, vehicleIds, scheduledAt: new Date(now - (depMin + 5) * 60_000), notes: c.notes, seedKey: c.key, drivers }, users.admin ?? null);
    if ("error" in r) throw new Error(r.error);
    await setConvoyStatus(r.id, "moving", new Date(now - depMin * 60_000));
    [cv] = await db.select().from(schema.convoys).where(eq(schema.convoys.id, r.id));
  }
  const trips = await db.select().from(schema.trips).where(eq(schema.trips.convoyId, cv.id));
  const len = pathLengthM(path);
  for (const [i, t] of trips.entries()) {
    const progress = Math.max(0.01, c.progress - (i * 400) / len);
    const pos = pointAlong(path, progress), next = pointAlong(path, Math.min(1, progress + 0.005));
    await db.update(schema.trips).set({ lastLat: pos[1], lastLon: pos[0], lastHeading: bearing(pos, next), lastSpeedKph: 82, lastFixAt: new Date(), progress, offRouteM: 15 }).where(eq(schema.trips.id, t.id));
    const have = await db.select({ id: schema.positions.id }).from(schema.positions).where(eq(schema.positions.tripId, t.id)).limit(1);
    if (!have.length) {
      const dep = t.departedAt ?? new Date(now - depMin * 60_000), pts = [];
      for (let k = 0; k <= 12; k++) { const p = pointAlong(path, (progress * k) / 12); pts.push({ vehicleId: t.vehicleId, tripId: t.id, at: new Date(dep.getTime() + ((now - dep.getTime()) * k) / 12), lat: p[1], lon: p[0], speedKph: 80, heading: bearing(pos, next), source: "phone" }); }
      await db.insert(schema.positions).values(pts);
    }
  }
  return `${cv.code} moving ${cor.name}`;
}
