/**
 * Query area at a past moment (map replay): what was inside the area at that time, with the same scoping as the live
 * Query area and the replay feed. Vehicles come from stored fixes (the last one within 15 minutes before the moment),
 * incidents from their status times, zone events from the hour before, advisories from their in-force window.
 * Passenger lists are not part of replay. Nothing here changes data.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { isStaff } from "@/lib/permissions";
import { canUseControlRoom } from "@/lib/nav";
import { scopeFor } from "@/lib/live";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { shapePoints, type Shapes } from "@/lib/advisories";
import { canSeeZoneHistory, zoneEventWhere } from "@/lib/geofence/access";
import { EVENT_LABEL, OUTCOME_LABEL, OUTCOME_TONE } from "@/lib/geofence/history";
import { drillHref } from "@/lib/drill";
import type { LngLat } from "@/lib/geo";
import { areaCond } from "@/lib/area/sql";
import { areaDescription, pointInArea, type Area } from "@/lib/area/geometry";
import type { AreaItem, AreaResult, AreaSection, AreaStat, Tone } from "@/lib/area/query";
import { tripLiveScope } from "./server";
import { fmtClock, fmtDay, incidentPhase } from "./core";

const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
const groupBy = <T,>(xs: T[], f: (x: T) => string) => { const m = new Map<string, number>(); for (const x of xs) m.set(f(x), (m.get(f(x)) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n })); };

export async function queryAreaAt(v: Viewer, area: Area, atMs: number): Promise<AreaResult> {
  if (!isStaff(v)) throw new Error("not_allowed");
  const scope = await scopeFor(v);
  const at = new Date(Math.min(atMs, Date.now()));
  const atIso = at.toISOString();
  const when = `${fmtClock(at.getTime(), false)} WAT on ${fmtDay(at.getTime())}`;
  const sections: AreaSection[] = [];
  const stats: AreaStat[] = [];
  const hidden: string[] = [];
  const tripVisible = scope.all || scope.tenantIds.length > 0 || scope.incidentIds.length > 0;

  /* ---- Vehicles: last fix within 15 minutes before the moment, inside the area ---- */
  type V = { trip_id: string; at: string; lon: number; lat: number; speed: number | null; code: string; plate: string; operator: string; origin: string; destination: string; priv: boolean; tenant_id: string };
  let veh: V[] = [];
  if (tripVisible) {
    veh = [...await db.execute<V>(sql`
      with last as (
        select distinct on (p.trip_id) p.trip_id, p.at, p.lon, p.lat, p.speed_kph from positions p
        where p.trip_id is not null and p.at <= ${atIso}::timestamptz and p.at > ${atIso}::timestamptz - interval '15 minutes'
        order by p.trip_id, p.at desc)
      select l.trip_id::text, l.at, l.lon, l.lat, l.speed_kph as speed, tr.code, vh.plate, t.name as operator, r.origin, r.destination, (tr.kind = 'private') as priv, tr.tenant_id::text
      from last l join trips tr on tr.id = l.trip_id join vehicles vh on vh.id = tr.vehicle_id join tenants t on t.id = tr.tenant_id join routes r on r.id = tr.route_id
      where ${tripLiveScope(scope)} and (tr.arrived_at is null or tr.arrived_at > ${atIso}::timestamptz) and ${areaCond(area, sql`l.lon`, sql`l.lat`)}
      order by t.name, tr.code limit 300`)];
  } else hidden.push("vehicles");
  const pub = veh.filter((x) => !x.priv), priv = veh.filter((x) => x.priv);
  if (tripVisible) {
    sections.push({
      id: "vehicles", title: "Vehicles", icon: "bus", total: pub.length, by: groupBy(pub, (x) => x.operator).slice(0, 5),
      items: pub.map((x) => ({ type: "trip" as const, id: x.trip_id, tripId: x.trip_id, title: `${x.plate} · ${x.operator}`, sub: `${x.origin} → ${x.destination}${x.speed != null ? ` · ${Math.round(x.speed)} km/h` : ""} · fix ${fmtClock(new Date(x.at).getTime(), false)}`, badge: { label: "On the road", tone: "ok" as Tone }, at: [x.lon, x.lat] as LngLat, href: `/trips/${x.trip_id}` })),
      note: `Positions as recorded at ${when}.`,
    });
    if (scope.all && priv.length) sections.push({ id: "private", title: "Private trips", icon: "user", total: priv.length, items: priv.map((x) => ({ type: "private" as const, id: x.trip_id, title: "Private trip", sub: `fix ${fmtClock(new Date(x.at).getTime(), false)}`, at: [x.lon, x.lat] as LngLat, href: null })) });
  }

  /* ---- Incidents active at the moment ---- */
  type I = { id: string; trigger: string; severity: string; status: string; lat: number; lon: number; created_at: string; ack_at: string | null; confirmed_at: string | null; closed_at: string | null; plate: string; operator: string; code: string | null; priv: boolean | null };
  let incs: (I & { phase: string })[] = [];
  if (canUseControlRoom(v)) {
    const ors = scope.all ? sql`true` : (() => { const o = []; if (scope.tenantIds.length) o.push(sql`i.tenant_id in (${list(scope.tenantIds)})`); if (scope.incidentIds.length) o.push(sql`i.id in (${list(scope.incidentIds)})`); return o.length ? sql`(${sql.join(o, sql` or `)})` : sql`false`; })();
    const rows = [...await db.execute<I>(sql`
      select i.id::text, i.trigger::text, i.severity::text, i.status::text, i.lat, i.lon, i.created_at, i.ack_at, i.confirmed_at, i.closed_at, vh.plate, t.name as operator, tr.code, (tr.kind = 'private') as priv
      from incidents i join vehicles vh on vh.id = i.vehicle_id join tenants t on t.id = i.tenant_id left join trips tr on tr.id = i.trip_id
      where i.lat is not null and ${ors} and i.created_at <= ${atIso}::timestamptz and (i.closed_at is null or i.closed_at > ${atIso}::timestamptz)
        and ${areaCond(area, sql`i.lon`, sql`i.lat`)} order by i.created_at desc limit 200`)];
    incs = rows.map((i) => ({ ...i, phase: incidentPhase({ at: new Date(i.created_at).getTime(), ackAt: i.ack_at ? new Date(i.ack_at).getTime() : null, confirmedAt: i.confirmed_at ? new Date(i.confirmed_at).getTime() : null, closedAt: i.closed_at ? new Date(i.closed_at).getTime() : null, status: i.status }, at.getTime()) ?? "" })).filter((i) => i.phase);
    sections.push({
      id: "incidents", title: "Incidents then", icon: "alert", total: incs.length, by: groupBy(incs, (i) => TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger),
      items: incs.map((i) => ({ type: "incident" as const, id: i.id, title: `${TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger} · ${i.priv && !scope.all ? "Private trip" : i.plate}`, sub: `raised ${fmtClock(new Date(i.created_at).getTime(), false)} · ${i.operator}${i.code ? ` · ${i.code}` : ""}`, badge: { label: i.phase, tone: (i.severity === "high" ? "alert" : "warn") as Tone }, at: [i.lon, i.lat] as LngLat, href: `/incidents/${i.id}` })),
    });
  } else hidden.push("incidents");

  /* ---- Zone events in the hour before the moment ---- */
  let zoneTotal = 0;
  if (canSeeZoneHistory(v)) {
    const zr = [...await db.execute<{ id: string; at: string; event: string; zone_name: string; outcome: string; lon: number; lat: number; plate: string; trip_id: string | null; priv: boolean | null }>(sql`
      select e.id::text, e.at, e.event, e.zone_name, e.outcome, e.lon, e.lat, vh.plate, e.trip_id::text, (tr.kind = 'private') as priv
      from zone_events e join vehicles vh on vh.id = e.vehicle_id left join trips tr on tr.id = e.trip_id
      where e.at <= ${atIso}::timestamptz and e.at > ${atIso}::timestamptz - interval '1 hour' and e.lat is not null and ${zoneEventWhere(v, "e")} and ${areaCond(area, sql`e.lon`, sql`e.lat`)}
      order by e.at desc limit 100`)];
    zoneTotal = zr.length;
    const zTone: Record<string, Tone> = { bad: "alert", warn: "warn", ok: "ok", info: "info", mute: "muted" };
    sections.push({
      id: "zones", title: "Zone events, hour before", icon: "shield", total: zoneTotal, by: groupBy(zr, (z) => OUTCOME_LABEL[z.outcome] ?? z.outcome),
      items: zr.map((z) => ({ type: "zone" as const, id: `ze:${z.id}`, tripId: z.priv && !scope.all ? null : z.trip_id, title: `${EVENT_LABEL[z.event] ?? z.event} · ${z.zone_name}`, sub: `${fmtClock(new Date(z.at).getTime(), false)} · ${z.priv && !scope.all ? "Private trip" : z.plate}`, badge: { label: OUTCOME_LABEL[z.outcome] ?? z.outcome, tone: zTone[OUTCOME_TONE[z.outcome] ?? "mute"] ?? "muted" }, at: [z.lon, z.lat] as LngLat, href: z.trip_id && !(z.priv && !scope.all) ? drillHref("zone_events", { trip: z.trip_id }) : drillHref("zone_events") })),
    });
  } else hidden.push("zone events");

  /* ---- Advisories in force at the moment ---- */
  const advRows = [...await db.execute<{ id: string; title: string; kind: string; area: string | null; shapes: Shapes | null; expires_at: string | null }>(sql`
    select a.id::text, a.title, a.kind, a.area, a.shapes, a.expires_at from advisories a
    where greatest(a.starts_at, a.created_at) <= ${atIso}::timestamptz and (a.expires_at is null or a.expires_at > ${atIso}::timestamptz)
      and (a.ended_at is null or a.ended_at > ${atIso}::timestamptz) and (a.active or a.ended_at is not null) limit 300`)];
  const advs = advRows.filter((a) => (a.shapes ? shapePoints(a.shapes) : []).some((p) => pointInArea(area, p)));
  sections.push({ id: "advisories", title: "Advisories then", icon: "shield", total: advs.length, items: advs.map((a): AreaItem => ({ type: "advisory", id: a.id, title: a.title, sub: `${a.kind.replace(/_/g, " ")}${a.area ? ` · ${a.area}` : ""}`, at: (a.shapes ? shapePoints(a.shapes)[0] : null) ?? null, href: null })) });

  if (tripVisible) stats.push({ key: "vehicles", label: "Vehicles", value: pub.length, sub: `at ${fmtClock(at.getTime(), false)}`, section: "vehicles" });
  if (scope.all && priv.length) stats.push({ key: "private", label: "Private trips", value: priv.length, section: "private" });
  if (canUseControlRoom(v)) stats.push({ key: "incidents", label: "Incidents then", value: incs.length, sub: incs.filter((i) => i.severity === "high").length ? `${incs.filter((i) => i.severity === "high").length} high severity` : undefined, section: "incidents", tone: incs.some((i) => i.severity === "high") ? "alert" : incs.length ? "warn" : undefined });
  if (canSeeZoneHistory(v)) stats.push({ key: "zones", label: "Zone events, hour before", value: zoneTotal, section: "zones" });
  stats.push({ key: "advisories", label: "Advisories then", value: advs.length, section: "advisories" });

  const summary = [
    `Replay moment: ${when}.`,
    `Area: ${areaDescription(area)}.`,
    ...stats.map((s) => `${s.label}: ${s.value}${s.sub ? ` (${s.sub})` : ""}.`),
    incs.length ? `Incidents active then: ${groupBy(incs, (i) => TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger).map((g) => `${g.label} ${g.n}`).join(", ")}.` : "",
    "Passenger lists are not part of replay.",
    hidden.length ? `Not visible to this account: ${hidden.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  return { area: { label: area.label, size: area.size, center: area.center, kind: area.input.kind, description: areaDescription(area), input: area.input }, at: atIso, asOf: atIso, stats, sections, help: [], summary, hidden };
}
