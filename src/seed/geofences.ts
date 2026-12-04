/**
 * Demo geofences along the demo routes (no personal data). Idempotent: demo zones are deleted and re-created.
 * Run on its own with `npm run db:seed:geofences`; `npm run db:seed:demo-map` also calls it.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { sql as dsql } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { pointAlong, type LngLat } from "@/lib/geo";
import { listAreas, getArea } from "@/lib/areas";
import { buildZoneGeom, zoneGeoJSON, actionFor, type ZoneKind } from "@/lib/geofence/core";

type Demo = {
  name: string; kind: ZoneKind; tenantSlug: string | null; severity: "low" | "medium" | "high"; notes: string;
  geom: { shape: "circle"; center: LngLat; radiusM: number } | { shape: "polygon"; ring: LngLat[] } | { shape: "area"; areaName: string };
  alertEnter?: boolean; alertExit?: boolean; dwellMin?: number | null; from?: number | null; to?: number | null; action?: "alarm" | "notify"; routeId?: string;
};

/** A thin polygon along part of a road path (fractions a..b), w degrees wide. */
function bandAlong(path: LngLat[], a: number, b: number, w = 0.02): LngLat[] {
  const pts: LngLat[] = [];
  for (let i = 0; i <= 12; i++) pts.push(pointAlong(path, a + ((b - a) * i) / 12));
  const off = (p: LngLat, q: LngLat, s: number): LngLat => { const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [Number((p[0] - (dy / l) * w * s).toFixed(5)), Number((p[1] + (dx / l) * w * s).toFixed(5))]; };
  const left = pts.map((p, i) => off(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)], 1));
  const right = pts.map((p, i) => off(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)], -1)).reverse();
  return [...left, ...right];
}

export async function seedDemoGeofences(): Promise<number> {
  const tenants = await db.select({ id: schema.tenants.id, slug: schema.tenants.slug }).from(schema.tenants).where(inArray(schema.tenants.slug, ["sc-demo-lines", "sc-demo-shuttle", "sunrise-motors", "eastline"]));
  const tid = (slug: string | null) => (slug ? tenants.find((t) => t.slug === slug)?.id ?? null : null);
  if (!tenants.length) { console.log("[demo] geofences skipped: no demo operators (run npm run db:seed:demo or db:seed:demo-map first)"); return 0; }
  const routeBy = async (slug: string, cond: ReturnType<typeof eq> | ReturnType<typeof like>) => {
    if (!tid(slug)) return null;
    const [r] = await db.select({ id: schema.routes.id, path: schema.routes.path }).from(schema.routes).where(and(eq(schema.routes.tenantId, tid(slug)!), cond));
    return r ? { id: r.id, path: r.path as LngLat[] } : null;
  };
  const demos: Demo[] = [];
  // Walkthrough data (npm run db:seed:demo): Port Harcourt → Abuja; trips 2 and 3 are on the road near Okene (66% of the way).
  const ph = await routeBy("sc-demo-lines", eq(schema.routes.seedKey, "demo-route-sc-demo-lines"));
  if (ph) {
    const q = pointAlong(ph.path, 0.72);
    demos.push({ name: "Abandoned quarry track, Okene (demo no-go)", kind: "no_go", tenantSlug: null, severity: "high", geom: { shape: "circle", center: [q[0] + 0.05, q[1] + 0.02], radiusM: 3000 }, notes: "Demo zone off the road. Simulated: no reason for a passenger bus to be here." });
    demos.push({ name: "Okene bypass junction (demo watch)", kind: "watch", tenantSlug: null, severity: "low", geom: { shape: "circle", center: pointAlong(ph.path, 0.7), radiusM: 3000 }, alertExit: true, dwellMin: 10, notes: "Demo zone. Busy junction: notify the control room on entry, exit and stops over 10 minutes." });
    demos.push({ name: "Okene–Lokoja night restriction (demo)", kind: "restricted", tenantSlug: "sc-demo-lines", severity: "medium", geom: { shape: "polygon", ring: bandAlong(ph.path, 0.74, 0.8) }, from: 22 * 60, to: 5 * 60, notes: "Demo zone. Operator policy: no travel on this stretch between 22:00 and 05:00." });
    demos.push({ name: "Lokoja approach (demo watch)", kind: "watch", tenantSlug: "sc-demo-lines", severity: "low", geom: { shape: "circle", center: pointAlong(ph.path, 0.84), radiusM: 2500 }, alertExit: true, notes: "Demo zone. Track arrivals into Lokoja." });
    if (tid("sc-demo-shuttle")) demos.push({ name: "Kogi Central (demo custom area)", kind: "custom", action: "notify", tenantSlug: "sc-demo-shuttle", severity: "low", geom: { shape: "area", areaName: "Kogi Central" }, alertExit: true, notes: "Demo zone from a senatorial district boundary." });
  }
  // Map demo data (npm run db:seed:demo-map): Sunrise Motors and Eastline routes.
  const ak = await routeBy("sunrise-motors", like(schema.routes.name, "Abuja – Kaduna"));
  const li = await routeBy("sunrise-motors", like(schema.routes.name, "Lagos – Ibadan"));
  const le = await routeBy("sunrise-motors", like(schema.routes.name, "Lagos – Enugu"));
  const ea = await routeBy("eastline", like(schema.routes.name, "Enugu – Abuja"));
  if (ak) {
    const p = pointAlong(ak.path, 0.6);
    // Off the road: only a vehicle pushed off route (`npm run simulate -- --detour SC-A2K9P`) drives into it.
    demos.push({ name: "Abandoned quarry track, Kaduna road (demo no-go)", kind: "no_go", tenantSlug: null, severity: "high", geom: { shape: "circle", center: [p[0] + 0.05, p[1] + 0.02], radiusM: 3000 }, notes: "Demo zone. Simulated: no reason for a passenger bus to be here." });
    demos.push({ name: "Suleja junction (demo watch)", kind: "watch", tenantSlug: null, severity: "low", geom: { shape: "circle", center: pointAlong(ak.path, 0.56), radiusM: 2500 }, dwellMin: 10, alertExit: true, notes: "Demo zone. Busy junction: notify the control room on entry, exit and stops over 10 minutes." });
    demos.push({ name: "Kaduna approach night restriction (demo)", kind: "restricted", tenantSlug: "sunrise-motors", severity: "medium", geom: { shape: "polygon", ring: bandAlong(ak.path, 0.82, 0.92) }, from: 22 * 60, to: 5 * 60, routeId: ak.id, notes: "Demo zone. Sunrise policy: no travel on this stretch between 22:00 and 05:00." });
  }
  if (li) demos.push({ name: "Ibadan toll approach (demo watch)", kind: "watch", tenantSlug: "sunrise-motors", severity: "low", geom: { shape: "circle", center: pointAlong(li.path, 0.76), radiusM: 1800 }, alertExit: true, notes: "Demo zone. Track arrivals into Ibadan." });
  if (le) demos.push({ name: "Ore interchange (demo custom)", kind: "custom", action: "notify", tenantSlug: "sunrise-motors", severity: "medium", geom: { shape: "circle", center: pointAlong(le.path, 0.5), radiusM: 4000 }, dwellMin: 20, notes: "Demo zone. Notify if a bus waits here more than 20 minutes." });
  if (ea) demos.push({ name: "Benue North West (demo custom area)", kind: "custom", action: "notify", tenantSlug: "eastline", severity: "low", geom: { shape: "area", areaName: "Benue North West" }, alertExit: true, notes: "Demo zone from a senatorial district boundary." });

  await db.delete(schema.geofences).where(eq(schema.geofences.isDemo, true));
  await db.execute(dsql`delete from zone_state where zone_key like 'g:%' and not exists (select 1 from geofences g where 'g:' || g.id::text = zone_key)`);
  let n = 0;
  for (const d of demos) {
    let areaRef: string | null = null;
    let built;
    if (d.geom.shape === "area") {
      const hit = listAreas("senatorial").find((a) => a.name === (d.geom as { areaName: string }).areaName);
      const a = hit ? getArea(hit.id) : null;
      if (!a) continue;
      areaRef = a.id;
      built = buildZoneGeom({ shape: "area", ring: a.ring });
    } else built = buildZoneGeom(d.geom);
    if (!built.ok) { console.warn(`[demo] geofence ${d.name}: ${built.error}`); continue; }
    const g = built.geom;
    await db.insert(schema.geofences).values({
      tenantId: tid(d.tenantSlug), name: d.name, kind: d.kind, action: actionFor(d.kind, d.action), shape: g.shape, ring: g.ring, centerLon: g.centerLon, centerLat: g.centerLat, radiusM: g.radiusM,
      areaRef, bbox: g.bbox, geojson: zoneGeoJSON(g.ring), alertEnter: d.alertEnter ?? true, alertExit: d.alertExit ?? false, dwellMin: d.dwellMin ?? null,
      activeFromMin: d.from ?? null, activeToMin: d.to ?? null, severity: d.severity, appliesTo: d.routeId ? "route" : "all", appliesRouteId: d.routeId ?? null,
      notes: d.notes, isDemo: true,
    });
    n++;
  }
  console.log(`[demo] geofences: ${n} demo zones`);
  return n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seedDemoGeofences();
  await sql.end();
}
