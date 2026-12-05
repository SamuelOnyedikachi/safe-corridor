/**
 * Resolves a map overlay to a Query area on the server, with the same access rules as the map that shows it:
 *  - geofences: platform zones, or zones of an operator in the viewer's live-map scope;
 *  - advisories, risk zones and parks: every staff member (they are on the staff live map already);
 *  - hotspot suggestions: the super admin, corridor admins and the central room (who review them);
 *  - route corridors: routes of an operator in the viewer's scope;
 *  - states, senatorial districts, LGAs and towns: public boundaries.
 */
import { and, eq, ilike, inArray, isNull, or, desc, asc } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { isStaff } from "@/lib/permissions";
import { scopeFor } from "@/lib/live";
import { getArea, searchAreas } from "@/lib/areas";
import type { LngLat } from "@/lib/geo";
import type { AreaInput } from "./geometry";
import { advisoryArea, boundaryArea, corridorArea, geofenceArea, overlayTitle, parkArea, polygonArea, type OverlayRef, type OverlayType } from "./overlayShapes";

const UUID = /^[0-9a-f-]{36}$/i;
export const canSeeHotspots = (v: Viewer) => v.isSuperAdmin || v.memberships.some((m) => m.role === "corridor_admin" || m.role === "central_operator");
export type OverlayHit = { type: OverlayType; id: string; label: string; sub?: string };

export async function resolveOverlay(v: Viewer, ref: OverlayRef): Promise<{ ok: true; input: AreaInput; type: OverlayType } | { ok: false; error: string; status: number }> {
  if (!isStaff(v)) return { ok: false, error: "Unauthorized", status: 401 };
  const none = { ok: false as const, error: "That map overlay was not found, or you can't see it.", status: 404 };
  const done = (type: OverlayType, input: AreaInput | null) => (input ? { ok: true as const, input, type } : { ok: false as const, error: "That overlay has no usable shape.", status: 400 });
  if (ref.type === "boundary") {
    const b = getArea(ref.id);
    return b ? done("boundary", boundaryArea(b)) : none;
  }
  if (!UUID.test(ref.id)) return none;
  const scope = await scopeFor(v);
  const inScope = (tenantId: string | null) => scope.all || tenantId === null || scope.tenantIds.includes(tenantId);
  switch (ref.type) {
    case "geofence": {
      const [g] = await db.select().from(schema.geofences).where(eq(schema.geofences.id, ref.id)).limit(1);
      return g && inScope(g.tenantId) ? done("geofence", geofenceArea({ ...g, ring: g.ring as LngLat[] })) : none;
    }
    case "advisory": {
      const [a] = await db.select().from(schema.advisories).where(eq(schema.advisories.id, ref.id)).limit(1);
      if (a) return done("advisory", advisoryArea({ title: a.title, shapes: a.shapes as never, centerLon: a.centerLon, centerLat: a.centerLat }));
      // Risk zones are drawn in the same advisory layer on the live map.
      return resolveOverlay(v, { type: "risk_zone", id: ref.id });
    }
    case "risk_zone": {
      const [c] = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.id, ref.id)).limit(1);
      return c ? done("risk_zone", polygonArea("risk_zone", c.name, c.polygon as LngLat[])) : none;
    }
    case "hotspot": {
      if (!canSeeHotspots(v)) return none;
      const [h] = await db.select().from(schema.hotspotSuggestions).where(eq(schema.hotspotSuggestions.id, ref.id)).limit(1);
      return h ? done("hotspot", polygonArea("hotspot", h.name, h.polygon as LngLat[])) : none;
    }
    case "corridor": {
      const [r] = await db.select().from(schema.routes).where(eq(schema.routes.id, ref.id)).limit(1);
      return r && (scope.all || scope.tenantIds.includes(r.tenantId)) ? done("corridor", corridorArea({ name: r.name, path: r.path as LngLat[], bufferM: r.bufferM })) : none;
    }
    case "park": {
      const [p] = await db.select().from(schema.parks).where(eq(schema.parks.id, ref.id)).limit(1);
      return p ? done("park", parkArea(p)) : none;
    }
  }
  return none;
}

/** Overlays to pick from in the Query area panel: by name, or (no search) the active zones first. Same access as resolveOverlay. */
export async function listOverlays(v: Viewer, q: string, per = 6): Promise<OverlayHit[]> {
  if (!isStaff(v)) return [];
  const term = q.trim().slice(0, 60);
  const like = term.length >= 2 ? `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const scope = await scopeFor(v);
  const out: OverlayHit[] = [];
  const gfScope = scope.all ? undefined : or(isNull(schema.geofences.tenantId), scope.tenantIds.length ? inArray(schema.geofences.tenantId, scope.tenantIds) : undefined);
  const gfs = await db.select({ id: schema.geofences.id, name: schema.geofences.name, kind: schema.geofences.kind, shape: schema.geofences.shape }).from(schema.geofences)
    .where(and(eq(schema.geofences.active, true), gfScope, like ? ilike(schema.geofences.name, like) : undefined)).orderBy(asc(schema.geofences.name)).limit(per);
  for (const g of gfs) out.push({ type: "geofence", id: g.id, label: overlayTitle("geofence", g.name), sub: `${g.kind.replace(/_/g, "-")} · ${g.shape}` });
  const advs = await db.select({ id: schema.advisories.id, title: schema.advisories.title, kind: schema.advisories.kind }).from(schema.advisories)
    .where(and(eq(schema.advisories.active, true), like ? ilike(schema.advisories.title, like) : undefined)).orderBy(desc(schema.advisories.createdAt)).limit(per);
  for (const a of advs) out.push({ type: "advisory", id: a.id, label: overlayTitle("advisory", a.title), sub: a.kind.replace(/_/g, " ") });
  const rz = await db.select({ id: schema.riskCorridors.id, name: schema.riskCorridors.name, severity: schema.riskCorridors.severity }).from(schema.riskCorridors)
    .where(and(eq(schema.riskCorridors.active, true), like ? ilike(schema.riskCorridors.name, like) : undefined)).orderBy(asc(schema.riskCorridors.name)).limit(per);
  for (const c of rz) out.push({ type: "risk_zone", id: c.id, label: overlayTitle("risk_zone", c.name), sub: `${c.severity} risk` });
  if (canSeeHotspots(v)) {
    const hs = await db.select({ id: schema.hotspotSuggestions.id, name: schema.hotspotSuggestions.name, n: schema.hotspotSuggestions.incidentCount }).from(schema.hotspotSuggestions)
      .where(and(eq(schema.hotspotSuggestions.status, "suggested"), like ? ilike(schema.hotspotSuggestions.name, like) : undefined)).orderBy(desc(schema.hotspotSuggestions.incidentCount)).limit(per);
    for (const h of hs) out.push({ type: "hotspot", id: h.id, label: overlayTitle("hotspot", h.name), sub: `${h.n} incidents · suggested` });
  }
  if (scope.all || scope.tenantIds.length) {
    const rs = await db.select({ id: schema.routes.id, name: schema.routes.name, bufferM: schema.routes.bufferM }).from(schema.routes)
      .where(and(eq(schema.routes.active, true), scope.all ? undefined : inArray(schema.routes.tenantId, scope.tenantIds), like ? ilike(schema.routes.name, like) : undefined)).orderBy(asc(schema.routes.name)).limit(per);
    for (const r of rs) out.push({ type: "corridor", id: r.id, label: overlayTitle("corridor", r.name), sub: `${(r.bufferM / 1000).toFixed(1)} km either side` });
  }
  if (like) {
    const ps = await db.select({ id: schema.parks.id, name: schema.parks.name, radiusM: schema.parks.radiusM, state: schema.parks.state }).from(schema.parks)
      .where(and(eq(schema.parks.active, true), ilike(schema.parks.name, like))).orderBy(asc(schema.parks.name)).limit(per);
    for (const p of ps) out.push({ type: "park", id: p.id, label: overlayTitle("park", p.name), sub: `${p.radiusM} m radius${p.state ? ` · ${p.state}` : ""}` });
    for (const b of searchAreas(term, per)) out.push({ type: "boundary", id: b.id, label: overlayTitle("boundary", b.name, b.level), sub: b.state && b.level !== "state" ? b.state : undefined });
  }
  return out;
}
