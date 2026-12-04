import { db, schema } from "@/db";
import { and, desc, eq, gt, gte, inArray } from "drizzle-orm";
import { evaluateFix, evaluateTick, settingsOf, type Fix, type CorridorLike } from "./rules";
import { raiseIncident } from "./incidents";
import type { LngLat } from "./geo";
import { detour, type TrailPoint } from "./trail";

/** The trip's fresh (not late) fixes from the last 15 minutes, oldest first. Used by the detour rule. */
export async function recentTrail(tripId: string, since = new Date(Date.now() - 15 * 60_000)): Promise<TrailPoint[]> {
  const rows = await db.select({ at: schema.positions.at, lat: schema.positions.lat, lon: schema.positions.lon, speedKph: schema.positions.speedKph }).from(schema.positions)
    .where(and(eq(schema.positions.tripId, tripId), eq(schema.positions.late, false), gte(schema.positions.at, since))).orderBy(desc(schema.positions.at)).limit(60);
  return rows.reverse();
}

const LIVE = ["boarding", "departed"] as const;

export async function activeTripFor(vehicleId: string) {
  const [t] = await db.select().from(schema.trips).where(and(eq(schema.trips.vehicleId, vehicleId), inArray(schema.trips.status, [...LIVE]))).limit(1);
  return t ?? null;
}

/** Stores a fix, updates the trip, and runs per-fix rules. Fixes older than the last one are stored as late backlog only. */
export async function processFix(vehicleId: string, fix: Fix, source: string) {
  const trip = await activeTripFor(vehicleId);
  // A fix stamped more than 2 minutes in the future (bad tracker clock or a forged report) is kept as backlog only:
  // accepting it would make every real fix after it look "late" and silence the alarms for that trip.
  const future = fix.at.getTime() > Date.now() + 2 * 60_000;
  const late = future || !!(trip?.lastFixAt && fix.at <= trip.lastFixAt) || Date.now() - fix.at.getTime() > 5 * 60_000;
  await db.insert(schema.positions).values({ vehicleId, tripId: trip?.id ?? null, at: fix.at, lat: fix.lat, lon: fix.lon, speedKph: fix.speedKph ?? null, heading: fix.heading ?? null, source, late });
  if (!trip) return { tripId: null, late, raised: [] as string[] };
  const [route] = await db.select().from(schema.routes).where(eq(schema.routes.id, trip.routeId));
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, trip.tenantId));
  const s = settingsOf(tenant?.settings);
  const recent = !late && trip.status === "departed" ? await recentTrail(trip.id) : undefined;
  const r = evaluateFix({ status: trip.status, path: route.path as LngLat[], bufferM: route.bufferM ?? s.deviationM, prevStoppedSince: trip.stoppedSince, fix, late, recent });
  if (!late) {
    await db.update(schema.trips).set({
      lastLat: fix.lat, lastLon: fix.lon, lastSpeedKph: fix.speedKph ?? null, lastHeading: fix.heading ?? null, lastFixAt: fix.at,
      stoppedSince: r.stoppedSince, offRouteM: r.offRouteM, progress: r.progress,
    }).where(eq(schema.trips.id, trip.id));
  }
  const raised: string[] = [];
  if (!late) {
    const { publishLive } = await import("./bus");
    await publishLive("fix", { tripId: trip.id }).catch(() => {});
    // Geofences, advisory / risk-zone warnings and origin-park auto-departure (fresh fixes only).
    const { evaluateZones } = await import("./geofence");
    await evaluateZones(trip, fix);
    if (trip.status === "departed") {
      const { checkArrival } = await import("./arrival");
      if (await checkArrival(trip.id, fix.lon, fix.lat)) return { tripId: trip.id, late, raised, arrived: true };
      if (trip.kind === "private") {
        const { checkPrivateArrival } = await import("./privateTrips");
        if (await checkPrivateArrival(trip.id, fix.lon, fix.lat)) return { tripId: trip.id, late, raised, arrived: true };
      }
    }
  }
  for (const t of r.triggers) {
    if (late && t.trigger === "deviation") continue;
    const { created } = await raiseIncident({ tripId: trip.id, vehicleId, tenantId: trip.tenantId, trigger: t.trigger, lat: fix.lat, lon: fix.lon, data: t.data });
    if (created) raised.push(t.trigger);
  }
  return { tripId: trip.id, late, raised };
}

export async function loadCorridors(): Promise<CorridorLike[]> {
  const rows = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.active, true));
  return rows.map((c) => ({ ...c, polygon: c.polygon as LngLat[] }));
}

/** Timer rules: long stops and signal loss inside risk corridors. */
export async function runRuleTick(now = new Date()) {
  const corridors = await loadCorridors();
  const rows = await db.select({ t: schema.trips, settings: schema.tenants.settings, path: schema.routes.path, bufferM: schema.routes.bufferM }).from(schema.trips)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(eq(schema.trips.status, "departed"));
  const allParks = await db.select().from(schema.parks);
  let n = 0;
  for (const { t, settings, path, bufferM } of rows) {
    // Detour rule on the stored route (catches a detour that ingest saw only partly, e.g. fixes arriving in a burst).
    if ((t.offRouteM ?? 0) > bufferM && t.lastFixAt && now.getTime() - t.lastFixAt.getTime() < 15 * 60_000) {
      const det = detour(await recentTrail(t.id, new Date(now.getTime() - 15 * 60_000)), path as LngLat[], bufferM);
      if (det.onDetour) {
        const { created } = await raiseIncident({ tripId: t.id, vehicleId: t.vehicleId, tenantId: t.tenantId, trigger: "deviation", lat: t.lastLat, lon: t.lastLon, data: { offRouteM: det.offRouteM, bufferM, fixes: det.fixes, source: "worker" } });
        if (created) n++;
      }
    }
    const triggers = evaluateTick({
      now, status: t.status, lastFixAt: t.lastFixAt, lastPos: t.lastLat != null && t.lastLon != null ? [t.lastLon, t.lastLat] : null,
      stoppedSince: t.stoppedSince, corridors, parks: allParks, settings: settingsOf(settings),
    });
    for (const tr of triggers) {
      const { created } = await raiseIncident({ tripId: t.id, vehicleId: t.vehicleId, tenantId: t.tenantId, trigger: tr.trigger, lat: t.lastLat, lon: t.lastLon, data: tr.data });
      if (created) n++;
    }
  }
  return n;
}
