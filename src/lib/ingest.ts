import { db, schema } from "@/db";
import { and, eq, inArray } from "drizzle-orm";
import { evaluateFix, evaluateTick, settingsOf, type Fix, type CorridorLike } from "./rules";
import { raiseIncident } from "./incidents";
import type { LngLat } from "./geo";

const LIVE = ["boarding", "departed"] as const;

export async function activeTripFor(vehicleId: string) {
  const [t] = await db.select().from(schema.trips).where(and(eq(schema.trips.vehicleId, vehicleId), inArray(schema.trips.status, [...LIVE]))).limit(1);
  return t ?? null;
}

/** Stores a fix, updates the trip, and runs per-fix rules. Fixes older than the last one are stored as late backlog only. */
export async function processFix(vehicleId: string, fix: Fix, source: string) {
  const trip = await activeTripFor(vehicleId);
  const late = !!(trip?.lastFixAt && fix.at <= trip.lastFixAt) || Date.now() - fix.at.getTime() > 5 * 60_000;
  await db.insert(schema.positions).values({ vehicleId, tripId: trip?.id ?? null, at: fix.at, lat: fix.lat, lon: fix.lon, speedKph: fix.speedKph ?? null, heading: fix.heading ?? null, source, late });
  if (!trip) return { tripId: null, late, raised: [] as string[] };
  const [route] = await db.select().from(schema.routes).where(eq(schema.routes.id, trip.routeId));
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, trip.tenantId));
  const s = settingsOf(tenant?.settings);
  const r = evaluateFix({ status: trip.status, path: route.path as LngLat[], bufferM: route.bufferM ?? s.deviationM, prevStoppedSince: trip.stoppedSince, fix, late });
  if (!late) {
    await db.update(schema.trips).set({
      lastLat: fix.lat, lastLon: fix.lon, lastSpeedKph: fix.speedKph ?? null, lastHeading: fix.heading ?? null, lastFixAt: fix.at,
      stoppedSince: r.stoppedSince, offRouteM: r.offRouteM, progress: r.progress,
    }).where(eq(schema.trips.id, trip.id));
  }
  const raised: string[] = [];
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
  const rows = await db.select({ t: schema.trips, settings: schema.tenants.settings }).from(schema.trips)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.trips.status, "departed"));
  const allParks = await db.select().from(schema.parks);
  let n = 0;
  for (const { t, settings } of rows) {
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
