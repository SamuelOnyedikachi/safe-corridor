/**
 * Sample geofences along the sample routes (no personal data). Idempotent: each zone has a seed_key, so re-running updates
 * it in place (zones from older seeds are adopted by their old names and renamed); sample zones no longer in the list are
 * removed. Run on its own with `npm run db:seed:geofences`; `npm run db:seed:demo-map` and `db:seed:demo` also call it.
 */
import { and, eq, inArray, like, notInArray, or, isNull } from "drizzle-orm";
import { sql as dsql } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { pointAlong, type LngLat } from "@/lib/geo";
import { listAreas, getArea, placeCentre } from "@/lib/areas";
import { buildZoneGeom, zoneGeoJSON, actionFor, type ZoneKind } from "@/lib/geofence/core";
import ROUTES from "@/lib/demo/routes.json";

type Demo = {
  key: string; legacy?: string; name: string; appliesTenantSlug?: string; kind: ZoneKind; tenantSlug: string | null; severity: "low" | "medium" | "high"; notes: string;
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
  const tenants = await db.select({ id: schema.tenants.id, slug: schema.tenants.slug }).from(schema.tenants).where(inArray(schema.tenants.slug, ["sc-demo-lines", "sc-demo-shuttle", "sunrise-motors", "eastline", "private-travellers", "sc-demo-gov"]));
  const tid = (slug: string | null) => (slug ? tenants.find((t) => t.slug === slug)?.id ?? null : null);
  if (!tenants.length) { console.log("[sample] geofences skipped: no sample operators (run npm run db:seed:demo or db:seed:demo-map first)"); return 0; }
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
    demos.push({ key: "gf-okene-quarry", legacy: "Abandoned quarry track, Okene (demo no-go)", name: "Old quarry track, Okene", kind: "no_go", tenantSlug: null, severity: "high", geom: { shape: "circle", center: [q[0] + 0.05, q[1] + 0.02], radiusM: 3000 }, notes: "Off-road track: no reason for a passenger vehicle to be here." });
    demos.push({ key: "gf-okene-junction", legacy: "Okene bypass junction (demo watch)", name: "Okene bypass junction", kind: "watch", tenantSlug: null, severity: "low", geom: { shape: "circle", center: pointAlong(ph.path, 0.7), radiusM: 3000 }, alertExit: true, dwellMin: 10, notes: "Busy junction: notify the control room on entry, exit and stops over 10 minutes." });
    demos.push({ key: "gf-okene-lokoja-night", legacy: "Okene–Lokoja night restriction (demo)", name: "Okene–Lokoja night restriction", kind: "restricted", tenantSlug: "sc-demo-lines", severity: "medium", geom: { shape: "polygon", ring: bandAlong(ph.path, 0.74, 0.8) }, from: 22 * 60, to: 5 * 60, notes: "Operator policy: no travel on this stretch between 22:00 and 05:00." });
    demos.push({ key: "gf-lokoja-approach", legacy: "Lokoja approach (demo watch)", name: "Lokoja approach", kind: "watch", tenantSlug: "sc-demo-lines", severity: "low", geom: { shape: "circle", center: pointAlong(ph.path, 0.84), radiusM: 2500 }, alertExit: true, notes: "Track arrivals into Lokoja." });
    if (tid("sc-demo-shuttle")) demos.push({ key: "gf-kogi-central", legacy: "Kogi Central (demo custom area)", name: "Kogi Central district", kind: "custom", action: "notify", tenantSlug: "sc-demo-shuttle", severity: "low", geom: { shape: "area", areaName: "Kogi Central" }, alertExit: true, notes: "Senatorial district boundary: notify on entry and exit." });
  }
  // Private trips group: the sample traveller's road (Lagos – Ibadan – Ilorin – Abuja), a restricted stretch south of Ilorin.
  if (tid("private-travellers")) {
    const road = (ROUTES as unknown as { stops: string[]; path: LngLat[] }[]).find((r) => r.stops.join(">") === "Lagos>Ibadan>Ogbomoso>Ilorin>Abuja")?.path;
    const from = placeCentre("Lagos", "Ikeja"), to = placeCentre("Federal Capital Territory", "Abuja Municipal");
    if (road && from && to) demos.push({ key: "gf-private-ilorin", name: "Ilorin southern approach", kind: "restricted", tenantSlug: null, appliesTenantSlug: "private-travellers", severity: "medium", geom: { shape: "polygon", ring: bandAlong([from, ...road, to], 0.485, 0.52, 0.03) }, notes: "Private travellers are warned and asked to acknowledge; the control room is told if they do not." });
  }
  // Government trips group: convoy watch on the approach to the Central Area, Abuja.
  if (tid("sc-demo-gov")) {
    const abj = placeCentre("Federal Capital Territory", "Abuja Municipal");
    if (abj) demos.push({ key: "gf-gov-central-area", name: "Central Area convoy approach", kind: "watch", tenantSlug: "sc-demo-gov", severity: "low", geom: { shape: "circle", center: [abj[0] + 0.02, abj[1] + 0.02], radiusM: 4000 }, alertExit: true, dwellMin: 15, notes: "Convoy desk: notify on arrival, departure and stops over 15 minutes." });
  }
  // Map sample data (npm run db:seed:demo-map): Sunrise Motors and Eastline routes.
  const ak = await routeBy("sunrise-motors", like(schema.routes.name, "Abuja – Kaduna"));
  const li = await routeBy("sunrise-motors", like(schema.routes.name, "Lagos – Ibadan"));
  const le = await routeBy("sunrise-motors", like(schema.routes.name, "Lagos – Enugu"));
  const ea = await routeBy("eastline", like(schema.routes.name, "Enugu – Abuja"));
  if (ak) {
    const p = pointAlong(ak.path, 0.6);
    // Off the road: only a vehicle pushed off route (`npm run simulate -- --detour SC-A2K9P`) drives into it.
    demos.push({ key: "gf-kaduna-quarry", legacy: "Abandoned quarry track, Kaduna road (demo no-go)", name: "Old quarry track, Kaduna road", kind: "no_go", tenantSlug: null, severity: "high", geom: { shape: "circle", center: [p[0] + 0.05, p[1] + 0.02], radiusM: 3000 }, notes: "Off-road track: no reason for a passenger vehicle to be here." });
    demos.push({ key: "gf-suleja-junction", legacy: "Suleja junction (demo watch)", name: "Suleja junction", kind: "watch", tenantSlug: null, severity: "low", geom: { shape: "circle", center: pointAlong(ak.path, 0.56), radiusM: 2500 }, dwellMin: 10, alertExit: true, notes: "Busy junction: notify the control room on entry, exit and stops over 10 minutes." });
    demos.push({ key: "gf-kaduna-night", legacy: "Kaduna approach night restriction (demo)", name: "Kaduna approach night restriction", kind: "restricted", tenantSlug: "sunrise-motors", severity: "medium", geom: { shape: "polygon", ring: bandAlong(ak.path, 0.82, 0.92) }, from: 22 * 60, to: 5 * 60, routeId: ak.id, notes: "Sunrise policy: no travel on this stretch between 22:00 and 05:00." });
  }
  if (li) demos.push({ key: "gf-ibadan-toll", legacy: "Ibadan toll approach (demo watch)", name: "Ibadan toll approach", kind: "watch", tenantSlug: "sunrise-motors", severity: "low", geom: { shape: "circle", center: pointAlong(li.path, 0.76), radiusM: 1800 }, alertExit: true, notes: "Track arrivals into Ibadan." });
  if (le) demos.push({ key: "gf-ore-interchange", legacy: "Ore interchange (demo custom)", name: "Ore interchange", kind: "custom", action: "notify", tenantSlug: "sunrise-motors", severity: "medium", geom: { shape: "circle", center: pointAlong(le.path, 0.5), radiusM: 4000 }, dwellMin: 20, notes: "Notify if a bus waits here more than 20 minutes." });
  if (ea) demos.push({ key: "gf-benue-nw", legacy: "Benue North West (demo custom area)", name: "Benue North West district", kind: "custom", action: "notify", tenantSlug: "eastline", severity: "low", geom: { shape: "area", areaName: "Benue North West" }, alertExit: true, notes: "Senatorial district boundary: notify on entry and exit." });

  let n = 0;
  const keep: string[] = [];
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
    if (!built.ok) { console.warn(`[sample] geofence ${d.name}: ${built.error}`); continue; }
    const g = built.geom;
    const appliesTenantId = d.appliesTenantSlug ? tid(d.appliesTenantSlug) : null;
    const vals = {
      seedKey: d.key, tenantId: tid(d.tenantSlug), name: d.name, kind: d.kind, action: actionFor(d.kind, d.action), shape: g.shape, ring: g.ring, centerLon: g.centerLon, centerLat: g.centerLat, radiusM: g.radiusM,
      areaRef, bbox: g.bbox, geojson: zoneGeoJSON(g.ring), alertEnter: d.alertEnter ?? true, alertExit: d.alertExit ?? false, dwellMin: d.dwellMin ?? null,
      activeFromMin: d.from ?? null, activeToMin: d.to ?? null, severity: d.severity,
      appliesTo: d.routeId ? "route" : appliesTenantId ? "operator" : "all", appliesRouteId: d.routeId ?? null, appliesTenantId,
      notes: d.notes, isDemo: true, active: true, updatedAt: new Date(),
    };
    // Found by seed_key; a zone from an older seed (same name, old "(demo …)" name) is adopted and renamed.
    const [byKey] = await db.select({ id: schema.geofences.id }).from(schema.geofences).where(eq(schema.geofences.seedKey, d.key));
    const [old] = byKey ? [byKey] : await db.select({ id: schema.geofences.id }).from(schema.geofences)
      .where(and(eq(schema.geofences.isDemo, true), isNull(schema.geofences.seedKey), inArray(schema.geofences.name, d.legacy ? [d.legacy, d.name] : [d.name])));
    let id: string;
    if (old) { await db.update(schema.geofences).set(vals).where(eq(schema.geofences.id, old.id)); id = old.id; }
    else id = (await db.insert(schema.geofences).values(vals).returning({ id: schema.geofences.id }))[0].id;
    // The history keeps the zone's current name.
    await db.update(schema.zoneEvents).set({ zoneName: d.name }).where(eq(schema.zoneEvents.geofenceId, id));
    keep.push(d.key);
    n++;
  }
  // Sample zones no longer in the list (or from seeds before seed keys) are removed.
  await db.delete(schema.geofences).where(and(eq(schema.geofences.isDemo, true), keep.length ? or(isNull(schema.geofences.seedKey), notInArray(schema.geofences.seedKey, keep)) : undefined));
  await db.execute(dsql`delete from zone_state where zone_key like 'g:%' and not exists (select 1 from geofences g where 'g:' || g.id::text = zone_key)`);
  const { invalidateGeofences } = await import("@/lib/geofence");
  invalidateGeofences();
  console.log(`[sample] geofences: ${n} sample zones (updated in place)`);
  return n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seedDemoGeofences();
  await sql.end();
}
