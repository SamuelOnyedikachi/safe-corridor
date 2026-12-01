/**
 * Moves demo vehicles along their routes by posting tracker fixes to /api/ingest/fix, like a real gateway would.
 * Usage: npm run simulate            (APP_URL and INGEST_SHARED_SECRET from .env)
 *        npm run simulate -- --detour SC-7KQ2M   (push one trip off its route to show a deviation alarm)
 */
import { eq } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { bearing, pointAlong, type LngLat } from "@/lib/geo";

const base = process.env.APP_URL ?? "http://localhost:3000";
const secret = process.env.INGEST_SHARED_SECRET ?? "";
const detour = process.argv.includes("--detour") ? process.argv[process.argv.indexOf("--detour") + 1] : null;
const STEP = 0.004;

const rows = await db.select({ t: schema.trips, path: schema.routes.path, device: schema.devices.identifier }).from(schema.trips)
  .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.devices, eq(schema.devices.vehicleId, schema.trips.vehicleId))
  .where(eq(schema.trips.status, "departed"));
console.log(`[simulate] ${rows.length} departed trips with trackers → ${base}`);
const prog = new Map(rows.map((r) => [r.t.id, r.t.progress ?? 0]));
for (let round = 0; round < 1000; round++) {
  for (const r of rows) {
    const p = Math.min(1, (prog.get(r.t.id) ?? 0) + STEP); prog.set(r.t.id, p);
    let pos = pointAlong(r.path as LngLat[], p); const ahead = pointAlong(r.path as LngLat[], Math.min(1, p + 0.01));
    if (detour && r.t.code === detour && round > 2) pos = [pos[0] + 0.05, pos[1] + 0.02];
    const res = await fetch(`${base}/api/ingest/fix`, { method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": secret },
      body: JSON.stringify({ device: r.device, fixes: [{ at: new Date().toISOString(), lat: pos[1], lon: pos[0], speed: 70 + Math.random() * 20, heading: bearing(pos, ahead) }] }) });
    const j = await res.json().catch(() => ({}));
    if ((j as { raised?: string[] }).raised?.length) console.log(`[simulate] ${r.t.code} raised`, (j as { raised: string[] }).raised);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
await sql.end();
