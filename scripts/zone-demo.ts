/**
 * Drives the walkthrough demo trips through the demo geofences, so zone history, alarms, driver warnings and the
 * origin-park auto-departure can be seen without real vehicles. Fixes go through the same ingest path as trackers.
 * Usage: npm run db:seed:geofences && npm run simulate:zones
 * Changes demo data only (the sc-demo-* trips). The boarding walkthrough trip leaves Garrison park, so it is departed
 * (or, if its release checks fail, flagged "left without release"); re-run `npm run db:seed:demo` for a fresh boarding trip.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { pointAlong, type LngLat } from "@/lib/geo";
import { processFix } from "@/lib/ingest";
import { destination } from "@/lib/mapTools";

const [route] = await db.select().from(schema.routes).where(eq(schema.routes.seedKey, "demo-route-sc-demo-lines"));
if (!route) { console.log("[zones] walkthrough demo not seeded (npm run db:seed:demo)"); process.exit(0); }
const path = route.path as LngLat[];
const demoTenants = (await db.select({ id: schema.tenants.id }).from(schema.tenants).where(inArray(schema.tenants.slug, ["sc-demo-lines", "sc-demo-shuttle"]))).map((t) => t.id);
const trips = await db.select({ id: schema.trips.id, code: schema.trips.code, status: schema.trips.status, vehicleId: schema.trips.vehicleId, progress: schema.trips.progress, parkId: schema.trips.parkId })
  .from(schema.trips).where(and(inArray(schema.trips.tenantId, demoTenants), inArray(schema.trips.status, ["boarding", "departed"])));

const plans: { vehicleId: string; code: string; pts: LngLat[] }[] = [];
let detoured = false;
const lerp = (a: LngLat, b: LngLat, f: number): LngLat => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
for (const t of trips) {
  if (t.status === "departed") {
    const p0 = t.progress ?? 0.66;
    const pts: LngLat[] = [];
    for (let i = 0; i <= 10; i++) pts.push(pointAlong(path, p0 + ((0.712 - p0) * i) / 10)); // into the Okene junction watch zone and out again
    if (!detoured) {
      detoured = true;
      // The first trip detours into the no-go zone off the road, waits, comes back and drives on into the night restriction.
      const road = pointAlong(path, 0.72), quarry: LngLat = [road[0] + 0.05, road[1] + 0.02];
      for (let i = 1; i <= 6; i++) pts.push(lerp(road, quarry, i / 6));
      pts.push(quarry, quarry);
      for (let i = 5; i >= 0; i--) pts.push(lerp(road, quarry, i / 6));
      for (let i = 1; i <= 6; i++) pts.push(pointAlong(path, 0.72 + (0.05 * i) / 6));
    }
    plans.push({ vehicleId: t.vehicleId, code: t.code, pts });
  } else if (t.parkId) {
    const [park] = await db.select().from(schema.parks).where(eq(schema.parks.id, t.parkId));
    const at: LngLat = [park.lon, park.lat];
    plans.push({ vehicleId: t.vehicleId, code: t.code, pts: [destination(at, 80, 30), destination(at, 120, 10), destination(at, 500, 5), destination(at, 900, 5), destination(at, 1300, 5), destination(at, 1800, 5)] });
  }
}
const n = Math.max(...plans.map((p) => p.pts.length));
// Inside the 5-minute "fresh" window and after each trip's last fix, oldest first (older fixes would be ignored as late).
const lastFix = Math.max(0, ...(await db.select({ at: schema.trips.lastFixAt }).from(schema.trips).where(inArray(schema.trips.id, trips.map((t) => t.id)))).map((r) => r.at?.getTime() ?? 0));
const start = Math.max(Date.now() - 4 * 60_000, lastFix + 1000);
const span = Math.max(n, Date.now() - 1000 - start);
for (let i = 0; i < n; i++) {
  const at = new Date(start + (i * span) / n);
  for (const p of plans) {
    const pt = p.pts[i];
    if (!pt) continue;
    const r = await processFix(p.vehicleId, { at, lat: pt[1], lon: pt[0], speedKph: 60, heading: null }, "phone");
    if (r.raised.length) console.log(`[zones] ${p.code} raised ${r.raised.join(", ")}`);
  }
}
const ev = await db.select({ zone: schema.zoneEvents.zoneName, event: schema.zoneEvents.event, outcome: schema.zoneEvents.outcome }).from(schema.zoneEvents).where(inArray(schema.zoneEvents.vehicleId, plans.map((p) => p.vehicleId)));
console.log(`[zones] ${plans.length} demo vehicles driven; ${ev.length} zone events`);
for (const e of ev) console.log(`  ${e.event.padEnd(6)} ${e.outcome.padEnd(14)} ${e.zone}`);
await sql.end();
process.exit(0);
