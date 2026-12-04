import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireViewer } from "@/lib/guard";
import { mapClientConfig } from "@/lib/map/config";
import { StaffHeader } from "@/components/StaffHeader";
import { listAreas } from "@/lib/areas";
import { canManageGeofences, canManagePlatformZones, canEditZone, seesAllZones, zoneTenantIds, zoneWhere } from "@/lib/geofence/access";
import type { LngLat } from "@/lib/geo";
import GeofenceEditor, { type Zone } from "./GeofenceEditor";

export const dynamic = "force-dynamic";
export const metadata = { title: "Geofences" };

export default async function GeofencesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const v = await requireViewer(canManageGeofences, "/admin/geofences");
  const { edit } = await searchParams;
  const all = seesAllZones(v);
  const tids = zoneTenantIds(v);
  const inT = (col: string) => (all ? sql`true` : tids.length ? sql`${sql.raw(col)} in (${sql.join(tids.map((x) => sql`${x}::uuid`), sql`, `)})` : sql`false`);
  const [zones, owners, routes, operators] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      select g.*, t.name as owner, r.name as route_name, ot.name as applies_operator,
        (select count(*)::int from zone_events e where e.geofence_id = g.id and e.at > now() - interval '7 days') as events7,
        (select count(*)::int from zone_state s where s.zone_key = 'g:' || g.id::text and s.inside) as inside_now
      from geofences g left join tenants t on t.id = g.tenant_id left join routes r on r.id = g.applies_route_id left join tenants ot on ot.id = g.applies_tenant_id
      where ${zoneWhere(v, "g")} order by g.active desc, g.name`),
    db.execute<{ id: string; name: string }>(sql`select id, name from tenants where type in ('company','fleet','park') and slug <> 'private-travellers' and ${inT("id")} order by name`),
    db.execute<{ id: string; name: string; tenant_id: string }>(sql`select id, name, tenant_id from routes where active and ${inT("tenant_id")} order by name limit 2000`),
    canManagePlatformZones(v) ? db.execute<{ id: string; name: string }>(sql`select id, name from tenants where type in ('company','fleet') and slug <> 'private-travellers' order by name`) : Promise.resolve([] as { id: string; name: string }[]),
  ]);
  const list: Zone[] = zones.map((g) => ({
    id: String(g.id), name: String(g.name), kind: String(g.kind), action: String(g.action), shape: String(g.shape), ring: g.ring as LngLat[], centerLon: Number(g.center_lon), centerLat: Number(g.center_lat),
    radiusM: g.radius_m == null ? null : Number(g.radius_m), areaRef: g.area_ref == null ? null : String(g.area_ref), alertEnter: !!g.alert_enter, alertExit: !!g.alert_exit, dwellMin: g.dwell_min == null ? null : Number(g.dwell_min),
    activeFromMin: g.active_from_min == null ? null : Number(g.active_from_min), activeToMin: g.active_to_min == null ? null : Number(g.active_to_min), severity: String(g.severity) as Zone["severity"],
    appliesTo: String(g.applies_to), appliesTenantId: g.applies_tenant_id == null ? null : String(g.applies_tenant_id), appliesRouteId: g.applies_route_id == null ? null : String(g.applies_route_id),
    appliesLabel: g.applies_to === "operator" ? String(g.applies_operator ?? "One operator") : g.applies_to === "route" ? String(g.route_name ?? "One route") : "All vehicles",
    tenantId: g.tenant_id == null ? null : String(g.tenant_id), owner: g.owner == null ? "Platform" : String(g.owner), notes: g.notes == null ? null : String(g.notes), active: !!g.active,
    events7: Number(g.events7 ?? 0), insideNow: Number(g.inside_now ?? 0), canEdit: canEditZone(v, { tenantId: g.tenant_id == null ? null : String(g.tenant_id) }),
  }));
  const areas = [...listAreas("state"), ...listAreas("senatorial")].map((a) => ({ id: a.id, label: a.label }));
  return (
    <div className="flex h-screen flex-col bg-night">
      <StaffHeader v={v} active="/admin/geofences" />
      <GeofenceEditor config={mapClientConfig({ staff: true })} zones={list} areas={areas} initialEdit={edit ?? null}
        owners={[...(canManagePlatformZones(v) ? [{ id: "", name: "Platform (all operators)" }] : []), ...owners.map((o) => ({ id: String(o.id), name: String(o.name) }))]}
        routes={routes.map((r) => ({ id: String(r.id), name: String(r.name), tenantId: String(r.tenant_id) }))}
        operators={operators.map((o) => ({ id: String(o.id), name: String(o.name) }))} />
    </div>
  );
}
