/**
 * Assistant tool "zone_activity": what happened in one geofence between two times (WAT) on a date.
 * Counts are computed here, over every matching record: zone events (entries, exits, dwell, alarms), incidents raised
 * inside the zone, and vehicles with recorded positions inside it. Scoping matches the replay feed and zone history:
 *  - the zone must be visible to the viewer (platform zones, or their own operators' zones; all for central / super admin);
 *  - zone events use zoneEventWhere, incidents the control-room scope, vehicles the live-map scope;
 *  - private trips are counted but never named for viewers who don't follow them live; government trips need scope.
 * Read-only. No names, phones or NINs.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Viewer } from "@/lib/auth";
import { canUseControlRoom } from "@/lib/nav";
import { scopeFor } from "@/lib/live";
import { getSettings } from "@/lib/settings";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { canSeeZoneHistory, zoneEventWhere } from "@/lib/geofence/access";
import { EVENT_LABEL, OUTCOME_LABEL } from "@/lib/geofence/history";
import { zoneDepthM } from "@/lib/geofence/core";
import type { LngLat } from "@/lib/geo";
import type { ToolArgs } from "@/lib/ai/copilotShared";
import { parseClock } from "@/lib/ai/copilotShared";
import type { ToolResult } from "@/lib/ai/copilotTools";
import { tripLiveScope } from "./server";
import { HOUR, fmtClock, fmtDay } from "./core";

const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}::uuid`), sql`, `);
const DAY = 24 * HOUR;

export const canAskZoneActivity = (v: Viewer) => canSeeZoneHistory(v) || canUseControlRoom(v);

/** [from, to) in ms for a WAT date and two clock times; defaults: the replay hour, or the two hours before now. */
export function zoneWindow(args: ToolArgs, ctx: { replayAt?: string | null; now?: number } = {}): { from: number; to: number } | { error: string } {
  const now = ctx.now ?? Date.now();
  const ref = ctx.replayAt ? Date.parse(ctx.replayAt) : now;
  const refDay = new Date(ref + HOUR).toISOString().slice(0, 10);
  const date = typeof args.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : refDay;
  const midnight = Date.parse(`${date}T00:00:00+01:00`);
  if (!Number.isFinite(midnight)) return { error: "I couldn't read that date." };
  const fm = typeof args.from === "string" ? parseClock(args.from) : null;
  const tm = typeof args.to === "string" ? parseClock(args.to) : null;
  let from: number, to: number;
  if (fm != null && tm != null) { from = midnight + fm * 60_000; to = midnight + tm * 60_000; if (to <= from) to += DAY; }
  else if (fm != null) { from = midnight + fm * 60_000; to = from + 2 * HOUR; }
  else if (date !== refDay) { from = midnight; to = midnight + DAY; }
  else { to = ref; from = ref - (ctx.replayAt ? HOUR : 2 * HOUR); }
  to = Math.min(to, now);
  if (to - from > DAY) from = to - DAY;
  if (to <= from) return { error: "That time is in the future." };
  return { from, to };
}

export async function zoneActivity(v: Viewer, args: ToolArgs, ctx: { replayAt?: string | null } = {}): Promise<ToolResult> {
  const base = { tool: "zone_activity" as const, title: "Zone activity", columns: [] as string[], rows: [] as (string | number)[][], total: 0 };
  if (!canAskZoneActivity(v)) return { ...base, kind: "error", summary: "Your account can't see zone history." };
  const name = String(args.zone ?? "").trim().slice(0, 80);
  if (name.length < 2) return { ...base, kind: "error", summary: "Which zone? Give its name, for example \"Okene bypass junction\"." };
  const w = zoneWindow(args, ctx);
  if ("error" in w) return { ...base, kind: "error", summary: w.error };
  const settings = await getSettings();
  const retentionFrom = Date.now() - settings.retentionDays * DAY;
  const scope = await scopeFor(v);
  const zScope = scope.all ? sql`true` : scope.tenantIds.length ? sql`(g.tenant_id is null or g.tenant_id in (${list(scope.tenantIds)}))` : sql`g.tenant_id is null`;
  const like = `%${name.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const zones = [...await db.execute<{ id: string; name: string; shape: string; ring: LngLat[]; center_lon: number; center_lat: number; radius_m: number | null; bbox: [number, number, number, number]; kind: string }>(sql`
    select g.id::text, g.name, g.shape, g.ring, g.center_lon, g.center_lat, g.radius_m, g.bbox, g.kind from geofences g
    where ${zScope} and (g.name ilike ${like} or ${name} ilike ('%' || g.name || '%')) order by (lower(g.name) = lower(${name})) desc, length(g.name) limit 5`)];
  if (!zones.length) {
    const some = [...await db.execute<{ name: string }>(sql`select g.name from geofences g where ${zScope} and g.active order by g.name limit 6`)].map((r) => r.name);
    return { ...base, kind: "error", summary: `I can't find a zone called "${name}" that you can see.${some.length ? ` Zones you can see include: ${some.join(", ")}.` : ""}` };
  }
  const z = zones[0];
  const fromIso = new Date(w.from).toISOString(), toIso = new Date(w.to).toISOString();
  const span = `${fmtClock(w.from, false)}–${fmtClock(w.to, false)} WAT on ${fmtDay(w.from)}`;
  const geom = { shape: z.shape, ring: z.ring, centerLon: z.center_lon, centerLat: z.center_lat, radiusM: z.radius_m, bbox: z.bbox };
  const inside = (lon: number, lat: number) => zoneDepthM(geom, [lon, lat]) >= 0;

  // Zone events on this geofence.
  let events: { id: string; at: string; event: string; outcome: string; plate: string; code: string | null; priv: boolean | null; gov: boolean }[] = [];
  if (canSeeZoneHistory(v)) {
    events = [...await db.execute<typeof events[number]>(sql`
      select e.id::text, e.at, e.event, e.outcome, vh.plate, tr.code, (tr.kind = 'private') as priv, (t.group_kind = 'government') as gov
      from zone_events e join vehicles vh on vh.id = e.vehicle_id join tenants t on t.id = e.tenant_id left join trips tr on tr.id = e.trip_id
      where e.geofence_id = ${z.id}::uuid and e.at >= ${fromIso}::timestamptz and e.at < ${toIso}::timestamptz and ${zoneEventWhere(v, "e")}
      order by e.at limit 5000`)];
    if (!scope.all) events = events.filter((e) => !e.gov || scope.tenantIds.length > 0);
  }
  // Incidents raised inside the zone.
  let incs: { id: string; created_at: string; trigger: string; severity: string; lon: number; lat: number }[] = [];
  if (canUseControlRoom(v)) {
    const iScope = scope.all ? sql`true` : (() => { const o = []; if (scope.tenantIds.length) o.push(sql`i.tenant_id in (${list(scope.tenantIds)})`); if (scope.incidentIds.length) o.push(sql`i.id in (${list(scope.incidentIds)})`); return o.length ? sql`(${sql.join(o, sql` or `)})` : sql`false`; })();
    incs = [...await db.execute<typeof incs[number]>(sql`
      select i.id::text, i.created_at, i.trigger::text, i.severity::text, i.lon, i.lat from incidents i
      where ${iScope} and i.lat is not null and i.created_at >= ${fromIso}::timestamptz and i.created_at < ${toIso}::timestamptz
        and i.lon between ${z.bbox[0] - 0.01} and ${z.bbox[2] + 0.01} and i.lat between ${z.bbox[1] - 0.01} and ${z.bbox[3] + 0.01} limit 2000`)].filter((i) => inside(i.lon, i.lat));
  }
  // Vehicles with recorded positions inside the zone (live-visible trips only).
  const pos = [...await db.execute<{ trip_id: string; at: string; lon: number; lat: number }>(sql`
    select p.trip_id::text, p.at, p.lon, p.lat from positions p join trips tr on tr.id = p.trip_id
    where ${tripLiveScope(scope)} and p.at >= ${fromIso}::timestamptz and p.at < ${toIso}::timestamptz
      and p.lon between ${z.bbox[0]} and ${z.bbox[2]} and p.lat between ${z.bbox[1]} and ${z.bbox[3]} limit 50000`)].filter((p) => inside(p.lon, p.lat));
  const vehicles = new Set(pos.map((p) => p.trip_id));

  const n = (k: string) => events.filter((e) => e.event === k).length;
  const alarms = events.filter((e) => e.outcome === "alarm").length;
  const warned = events.filter((e) => e.outcome === "warned" || e.outcome === "notified").length;
  const parts = [
    `${events.length} zone event${events.length === 1 ? "" : "s"}${events.length ? ` (${n("enter")} entered, ${n("exit")} left${n("dwell") ? `, ${n("dwell")} stayed too long` : ""}${alarms ? `, ${alarms} alarm${alarms === 1 ? "" : "s"}` : ""}${warned ? `, ${warned} notified or warned` : ""})` : ""}`,
    canUseControlRoom(v) ? `${incs.length} incident${incs.length === 1 ? "" : "s"} raised inside the zone${incs.length ? ` (${[...new Set(incs.map((i) => TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger))].join(", ")})` : ""}` : "",
    `${vehicles.size} vehicle${vehicles.size === 1 ? "" : "s"} recorded inside it`,
  ].filter(Boolean);
  const note = w.from < retentionFrom ? ` Positions older than ${settings.retentionDays} days are not kept, so vehicle counts before then are incomplete.` : "";
  const timeline: { at: number; row: (string | number)[] }[] = [
    ...events.map((e) => ({ at: Date.parse(e.at), row: [fmtClock(Date.parse(e.at), false), `${EVENT_LABEL[e.event] ?? e.event}`, e.priv && !scope.all ? "Private trip" : e.plate, OUTCOME_LABEL[e.outcome] ?? e.outcome] })),
    ...incs.map((i) => ({ at: Date.parse(i.created_at), row: [fmtClock(Date.parse(i.created_at), false), `Incident: ${TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger}`, "", `${i.severity} severity`] })),
  ].sort((a, b) => a.at - b.at);
  return {
    tool: "zone_activity", kind: "metric", title: `${z.name}, ${span}`,
    summary: `${z.name}, ${span}: ${parts.join("; ")}.${note}`,
    total: events.length + incs.length,
    columns: ["Time (WAT)", "What", "Vehicle", "Outcome"],
    rows: timeline.slice(0, 15).map((x) => x.row),
    partial: timeline.length > 15,
    link: { href: `/control?replay=${encodeURIComponent(fromIso)}&zone=${z.id}`, label: "Replay this on the map" },
  };
}
