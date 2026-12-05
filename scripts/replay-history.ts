/**
 * Builds recorded history for map replay from the sample and simulation trips, so replay has something to play back on a
 * fresh install: fixes every minute along each trip's route over the last N hours (before its first real fix), the zone
 * entries and exits those fixes make, a few incidents with acknowledge / close times, and an advisory that came and went.
 * Usage: npm run simulate:replay                (last 6 hours)
 *        npm run simulate:replay -- --hours 12  (up to 24)
 *        npm run simulate:replay -- --simulation (switch the network simulation on first, for many more vehicles)
 * Touches sample data only: trips of is_demo organisations and the sample private trips (seed keys demo-private*).
 * Safe to re-run: what it added before is replaced.
 */
import { and, eq, inArray, sql as dsql } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { bearing, pointAlong, type LngLat } from "@/lib/geo";
import { outcomeFor, zoneAppliesTo, zoneDepthM } from "@/lib/geofence/core";
import { appendEvent } from "@/lib/incidents";
import { hash01, simulationStatus, switchSimulation } from "@/lib/demo";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const HOURS = Math.min(24, Math.max(1, Number(arg("--hours") ?? 6)));
const SOURCE = "replay-sim";
const NOTE = "Simulated history for map replay.";
const MIN = 60_000;
const now = Date.now();
const from = now - HOURS * 3_600_000;

if (process.argv.includes("--simulation")) {
  const st = await simulationStatus();
  if (!st.on) { await switchSimulation(true); console.log("[replay] network simulation switched on"); }
}

// Replace the earlier legs a previous run added.
const oldHist = (await db.select({ id: schema.trips.id }).from(schema.trips).where(dsql`${schema.trips.seedKey} like 'replay-hist:%'`)).map((r) => r.id);
if (oldHist.length) {
  await db.delete(schema.positions).where(inArray(schema.positions.tripId, oldHist));
  await db.delete(schema.incidents).where(inArray(schema.incidents.tripId, oldHist));
  await db.delete(schema.trips).where(inArray(schema.trips.id, oldHist));
}

const sampleTenants = (await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.isDemo, true))).map((t) => t.id);
const rows = await db.select({ t: schema.trips, path: schema.routes.path, mins: schema.routes.expectedMinutes, slug: schema.tenants.slug })
  .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
  .where(and(inArray(schema.trips.status, ["departed", "arrived"]), dsql`(${schema.trips.tenantId} in (${dsql.join((sampleTenants.length ? sampleTenants : ["00000000-0000-0000-0000-000000000000"]).map((x) => dsql`${x}::uuid`), dsql`, `)}) or ${schema.trips.seedKey} like 'demo-private%')`,
    dsql`${schema.trips.departedAt} is not null and ${schema.trips.departedAt} < now() and (${schema.trips.arrivedAt} is null or ${schema.trips.arrivedAt} > ${new Date(from).toISOString()}::timestamptz)`));
console.log(`[replay] ${rows.length} sample trips overlap the last ${HOURS} h`);
if (!rows.length) { console.log("[replay] nothing to do (seed the sample data, or add --simulation)"); await sql.end(); process.exit(0); }

// Earlier legs: simulation vehicles shuttle back and forth on their route, so give each one the trips it would have made
// before its current one (arrived, back to back with a 10-minute turnaround) until the window start.
const paceOf = (id: string) => 0.82 + hash01(id) * 0.3;
let legs = 0;
for (const r of [...rows]) {
  if (!r.slug.startsWith("demo-") || !r.t.departedAt) continue;
  let dep = r.t.departedAt.getTime();
  let cur = r.t.routeId;
  for (let k = 0; dep > from + 15 * MIN && k < 12; k++) {
    const [route] = await db.select().from(schema.routes).where(eq(schema.routes.id, cur));
    const [back] = await db.select().from(schema.routes).where(and(eq(schema.routes.tenantId, r.t.tenantId), eq(schema.routes.origin, route.destination), eq(schema.routes.destination, route.origin))).limit(1);
    if (!back) break;
    const code = `SC-${Array.from({ length: 5 }, (_, i) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(hash01(`${r.t.id}:${k}:${i}`) * 32)]).join("")}`;
    const key = `replay-hist:${r.t.vehicleId}:${k}`;
    const arrivedAt = new Date(dep - 10 * MIN);
    const tmpId = `${r.t.id}:${k}`;
    const durMs = (back.expectedMinutes * MIN) / paceOf(tmpId);
    const departedAt = new Date(arrivedAt.getTime() - durMs);
    const end = (back.path as LngLat[])[(back.path as LngLat[]).length - 1];
    const taken = await db.select({ id: schema.trips.id }).from(schema.trips).where(eq(schema.trips.code, code)).limit(1);
    if (taken.length) break;
    const [nt] = await db.insert(schema.trips).values({ tenantId: r.t.tenantId, vehicleId: r.t.vehicleId, routeId: back.id, code, seedKey: key, status: "arrived", scheduledAt: departedAt, departedAt, arrivedAt, progress: 1, lastLat: end[1], lastLon: end[0], lastFixAt: arrivedAt }).returning();
    await db.insert(schema.tripEvents).values({ tripId: nt.id, tenantId: nt.tenantId, at: departedAt, fromStatus: "scheduled", toStatus: "departed" });
    rows.push({ t: nt, path: back.path, mins: Math.round(durMs / MIN), slug: r.slug });
    legs++;
    dep = departedAt.getTime(); cur = back.id;
  }
}
if (legs) console.log(`[replay] ${legs} earlier simulation legs added`);

const tripIds = rows.map((r) => r.t.id), vehicleIds = [...new Set(rows.map((r) => r.t.vehicleId))];
// Replace what an earlier run added.
await db.delete(schema.positions).where(and(eq(schema.positions.source, SOURCE), inArray(schema.positions.tripId, tripIds)));
await db.execute(dsql`delete from zone_events where vehicle_id in (${dsql.join(vehicleIds.map((x) => dsql`${x}::uuid`), dsql`, `)}) and at >= ${new Date(from - 3_600_000).toISOString()}::timestamptz and created_at - at > interval '5 minutes'`);
const oldInc = await db.select({ id: schema.incidents.id }).from(schema.incidents).where(and(eq(schema.incidents.description, NOTE), inArray(schema.incidents.vehicleId, vehicleIds)));
if (oldInc.length) await db.delete(schema.incidents).where(inArray(schema.incidents.id, oldInc.map((i) => i.id)));

const firstReal = new Map((await db.execute<{ trip_id: string; at: string }>(dsql`select trip_id::text, min(at) as at from positions where trip_id in (${dsql.join(tripIds.map((x) => dsql`${x}::uuid`), dsql`, `)}) and at >= ${new Date(from).toISOString()}::timestamptz group by trip_id`)).map((r) => [r.trip_id, new Date(r.at).getTime()]));
const zones = (await db.select().from(schema.geofences).where(eq(schema.geofences.active, true)));
let nPos = 0, nZone = 0, nInc = 0;
// Two trips make an unscheduled stop (earlier legs that run well inside the window, so the stop is always generated).
const inWindow = rows.filter((r) => (r.t.seedKey ?? "").startsWith("replay-hist:") && r.t.departedAt!.getTime() > from + 20 * MIN && r.t.arrivedAt!.getTime() - r.t.departedAt!.getTime() > 50 * MIN);
const stopTrips = new Set(inWindow.sort((a, b) => hash01(a.t.id) - hash01(b.t.id)).slice(0, 2).map((r) => r.t.id));

for (const { t, path: rawPath, mins, slug } of rows) {
  const path = rawPath as LngLat[];
  const dep = t.departedAt!.getTime();
  const end = Math.min(t.arrivedAt?.getTime() ?? now, (firstReal.get(t.id) ?? now) - 30_000, t.lastFixAt && !firstReal.has(t.id) ? Math.max(t.lastFixAt.getTime(), dep) : now);
  const start = Math.max(dep, from);
  if (end - start < 2 * MIN) continue;
  // Where the trip was at a time: simulation trips use their own pace; others move evenly up to their last known progress.
  const sim = slug.startsWith("demo-");
  const hist = (t.seedKey ?? "").startsWith("replay-hist:");
  const durMs = hist ? Math.max(MIN, (t.arrivedAt!.getTime() - dep)) : (mins * MIN) / paceOf(t.id);
  const lastAt = t.arrivedAt?.getTime() ?? t.lastFixAt?.getTime() ?? now;
  const lastP = t.status === "arrived" ? 1 : t.progress ?? 0.5;
  const progAt = (at: number) => Math.max(0, Math.min(1, sim ? (at - dep) / durMs : ((at - dep) / Math.max(MIN, lastAt - dep)) * lastP));
  // Stopping trips make an unscheduled 14-minute stop in the middle of the window (it shows as a pause, then a long-stop alarm).
  const stopAt = stopTrips.has(t.id) ? Math.round((start + end) / 2 / MIN) * MIN : null;
  const pts: (typeof schema.positions.$inferInsert)[] = [];
  for (let at = Math.ceil(start / MIN) * MIN; at < end; at += MIN) {
    let shifted = at;
    if (stopAt != null && at > stopAt) shifted = Math.max(stopAt, at - 14 * MIN);
    const f = progAt(shifted);
    const p = pointAlong(path, f), ahead = pointAlong(path, Math.min(1, f + 0.004));
    const stopped = stopAt != null && at > stopAt && at <= stopAt + 14 * MIN;
    pts.push({ vehicleId: t.vehicleId, tripId: t.id, at: new Date(at), lat: p[1], lon: p[0], speedKph: stopped ? 0 : Math.round(62 + hash01(t.id + at) * 34), heading: bearing(p, ahead), source: SOURCE });
  }
  for (let i = 0; i < pts.length; i += 1000) await db.insert(schema.positions).values(pts.slice(i, i + 1000));
  nPos += pts.length;
  await db.execute(dsql`update trip_events set at = ${t.departedAt!.toISOString()}::timestamptz where trip_id = ${t.id}::uuid and to_status = 'departed' and at <> ${t.departedAt!.toISOString()}::timestamptz`);

  // Zone entries and exits along the generated fixes.
  const state = new Map<string, boolean>();
  for (const p of pts) {
    const at = (p.at as Date).getTime();
    for (const z of zones) {
      if (!zoneAppliesTo(z, { tenantId: t.tenantId, routeId: t.routeId })) continue;
      const inside = zoneDepthM({ ...z, ring: z.ring as LngLat[] }, [p.lon, p.lat]) > 0;
      const was = state.get(z.id) ?? false;
      if (inside === was) continue;
      state.set(z.id, inside);
      const type = inside ? "enter" : "exit";
      const outcome = outcomeFor(z, { type, at: new Date(at) });
      await db.insert(schema.zoneEvents).values({ zoneType: "geofence", geofenceId: z.id, zoneName: z.name, zoneKind: z.kind, tenantId: t.tenantId, vehicleId: t.vehicleId, tripId: t.id, event: type, at: new Date(at), lat: p.lat, lon: p.lon, outcome });
      nZone++;
      if (outcome === "alarm" && type === "enter") { await addIncident(t, "geofence", z.severity, at + 20_000, p.lon, p.lat, `${z.name}`); nInc++; }
    }
  }
  if (stopAt != null) {
    const p = pts.find((x) => (x.at as Date).getTime() >= stopAt);
    if (p) { await addIncident(t, "long_stop", "medium", stopAt + 8 * MIN, p.lon, p.lat, "Unscheduled stop"); nInc++; }
  }
}

async function addIncident(t: typeof schema.trips.$inferSelect, trigger: "geofence" | "long_stop", severity: "low" | "medium" | "high", at: number, lon: number, lat: number, what: string) {
  const ack = at + (2 + hash01(t.id + trigger) * 3) * MIN, closed = ack + (10 + hash01(trigger + t.id) * 15) * MIN;
  const done = closed < now;
  const [inc] = await db.insert(schema.incidents).values({
    tenantId: t.tenantId, tripId: t.id, vehicleId: t.vehicleId, trigger, severity, status: done ? "closed" : "acknowledged", owningRoom: "operator", description: NOTE,
    ackDeadline: new Date(at + 3 * MIN), ackAt: new Date(Math.min(ack, now)), closedAt: done ? new Date(closed) : null, outcome: done ? "resolved" : null, lat, lon, createdAt: new Date(at),
  }).returning();
  await appendEvent(inc.id, "raised", null, what, { lat, lon, simulated: true }, new Date(at));
  await appendEvent(inc.id, "acknowledged", null, null, null, new Date(Math.min(ack, now)));
  if (done) await appendEvent(inc.id, "closed", null, "Resolved", null, new Date(closed));
}

// An advisory that was in force for part of the window (appears and clears during replay).
const advTitle = "Lane closure near Lokoja (cleared)";
await db.delete(schema.advisories).where(and(eq(schema.advisories.title, advTitle), eq(schema.advisories.isDemo, true)));
const c: LngLat = [6.75, 7.74];
await db.insert(schema.advisories).values({
  kind: "closure", title: advTitle, details: "One lane closed for repairs; traffic was single-file.", severity: "medium", isDemo: true, active: false, area: "Okene, Kogi",
  shapes: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: [[c[0] - 0.05, c[1] - 0.02], [c[0], c[1]], [c[0] + 0.05, c[1] + 0.03]] }, properties: { tool: "line" } }] },
  centerLon: c[0], centerLat: c[1], startsAt: new Date(now - Math.min(HOURS, 5) * 0.8 * 3_600_000), createdAt: new Date(now - Math.min(HOURS, 5) * 0.8 * 3_600_000), endedAt: new Date(now - Math.min(HOURS, 5) * 0.3 * 3_600_000),
});

console.log(`[replay] added ${nPos} fixes, ${nZone} zone events, ${nInc} incidents and one advisory window`);
await sql.end();
process.exit(0);
