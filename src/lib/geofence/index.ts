/**
 * Geofencing, the database part. Called from ingest for every fresh fix (late or replayed fixes are skipped there and again
 * in the state machine) and from the worker tick (dwell timers). Three kinds of zone run through the same state machine:
 *  - custom geofences (geofences table): enter / exit / dwell raise a "geofence" alarm (no-go, restricted, custom=alarm)
 *    or a control-room notice (watch, custom=notify);
 *  - live advisories and risk zones (approved hotspots become risk zones): entering one warns the driver with the same
 *    banner, Acknowledge and SMS fallback as proximity alerts, rate-limited;
 *  - the origin park of a boarding trip: leaving it departs the trip (departedBy "geofence") when the release checks pass.
 * Private trips (settings switch privateGeofences): no-go, restricted, advisory and risk zones warn the traveller in the
 * passenger app with Acknowledge (traveller_alerts). The control room is alerted at once only for a no-go zone, otherwise
 * only when the warning is not acknowledged within PRIVATE_ACK_MS (worker tick).
 * Every event is written to zone_events (the entry and exit history).
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { LngLat } from "@/lib/geo";
import { getSettings } from "@/lib/settings";
import { hasGeofenceGeog } from "@/lib/geoDb";
import { allowShared } from "@/lib/rateLimit";
import { corridorActive, type Fix } from "@/lib/rules";
import { ADVISORY_KINDS, isAdvisoryKind } from "@/lib/advisories";
import {
  EMPTY_STATE, advisoryDepthM, dwellDue, marginsFor, outcomeFor, parkDepthM, stepPark, stepZone, zoneAppliesTo, zoneDepthM, zoneWarningText,
  ZONE_KIND_LABEL, isZoneKind, privateZoneDecision, travellerWarningText, PRIVATE_ACK_MS, PRIVATE_ZONE_KINDS, type ZoneState, type ZoneStepEvent,
} from "./core";

export type GeofenceRow = typeof schema.geofences.$inferSelect;
type Trip = typeof schema.trips.$inferSelect;
type StateRow = typeof schema.zoneState.$inferSelect;

/** Per driver: at most this many zone warnings per 10 minutes; the same zone warns the same vehicle at most once per 2 hours. */
export const ZONE_WARN_PER_10_MIN = 3;
export const ZONE_WARN_COOLDOWN_MS = 2 * 3_600_000;
/** A state older than this (vehicle parked overnight, tracker off) is forgotten instead of producing a stale exit. */
export const STATE_STALE_MS = 6 * 3_600_000;
/** Corridor and advisory warnings: enter 25 m inside, exit 100 m outside. */
const WARN_MARGINS = { enterM: 25, exitM: 100 };

/* ---------------- caches ---------------- */
let gfCache: { at: number; p: Promise<GeofenceRow[]> } | null = null;
export function activeGeofences(): Promise<GeofenceRow[]> {
  if (!gfCache || Date.now() - gfCache.at > 15_000) {
    const p = db.select().from(schema.geofences).where(eq(schema.geofences.active, true));
    gfCache = { at: Date.now(), p };
    p.catch(() => { gfCache = null; });
  }
  return gfCache.p;
}
export function invalidateGeofences() { gfCache = null; }

type WarnZone = { key: string; type: "advisory" | "corridor"; id: string; name: string; kindLabel: string; depth: (p: LngLat) => number };
let wzCache: { at: number; p: Promise<WarnZone[]> } | null = null;
async function loadWarnZones(now: Date): Promise<WarnZone[]> {
  const { activeAdvisories } = await import("@/lib/advisories");
  const [advs, cors] = await Promise.all([activeAdvisories(now), db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.active, true))]);
  const out: WarnZone[] = [];
  for (const a of advs) {
    const feats = ((a.shapes as { features?: { geometry: { type: string; coordinates: unknown } }[] })?.features ?? []).filter((f) => f?.geometry);
    if (!feats.length) continue;
    out.push({ key: `a:${a.id}`, type: "advisory", id: a.id, name: a.title, kindLabel: (isAdvisoryKind(a.kind) ? ADVISORY_KINDS[a.kind] : ADVISORY_KINDS.other).label, depth: (p) => advisoryDepthM(feats, p) });
  }
  for (const c of cors) {
    const ring = c.polygon as LngLat[];
    if (ring.length < 3) continue;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const bbox: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const corr = { ...c, polygon: ring };
    out.push({ key: `c:${c.id}`, type: "corridor", id: c.id, name: c.name, kindLabel: "Risk zone", depth: (p) => (corridorActive(corr, now) ? zoneDepthM({ shape: "polygon", ring, radiusM: null, centerLon: 0, centerLat: 0, bbox }, p) : -1e6) });
  }
  return out;
}
function warnZones(now: Date): Promise<WarnZone[]> {
  if (!wzCache || Date.now() - wzCache.at > 30_000) {
    const p = loadWarnZones(now);
    wzCache = { at: Date.now(), p };
    p.catch(() => { wzCache = null; });
  }
  return wzCache.p;
}

/* ---------------- state rows ---------------- */
const toState = (r: StateRow | undefined, at: Date): ZoneState => {
  if (!r) return { ...EMPTY_STATE };
  const s: ZoneState = { inside: r.inside, enteredAt: r.enteredAt, pending: (r.pending as ZoneState["pending"]) ?? null, pendingCount: r.pendingCount, pendingSince: r.pendingSince, lastFixAt: r.lastFixAt, dwellAlertedAt: r.dwellAlertedAt };
  return s.lastFixAt && at.getTime() - s.lastFixAt.getTime() > STATE_STALE_MS ? { ...EMPTY_STATE } : s;
};
async function saveState(key: string, vehicleId: string, tripId: string | null, s: ZoneState) {
  const vals = { inside: s.inside, enteredAt: s.enteredAt, pending: s.pending, pendingCount: s.pendingCount, pendingSince: s.pendingSince, lastFixAt: s.lastFixAt, dwellAlertedAt: s.dwellAlertedAt, tripId, updatedAt: new Date() };
  await db.insert(schema.zoneState).values({ zoneKey: key, vehicleId, ...vals })
    .onConflictDoUpdate({ target: [schema.zoneState.zoneKey, schema.zoneState.vehicleId], set: vals });
}
/** Only keep rows that carry information: inside, or a change in progress. Outside-and-idle rows are deleted. */
async function persist(key: string, vehicleId: string, tripId: string | null, s: ZoneState, hadRow: boolean) {
  if (s.inside || s.pending) await saveState(key, vehicleId, tripId, s);
  else if (hadRow) await db.delete(schema.zoneState).where(and(eq(schema.zoneState.zoneKey, key), eq(schema.zoneState.vehicleId, vehicleId)));
}

/** Geofences that could matter for this point: near it (PostGIS ST_DWithin when available, else the bounding box). */
async function nearbyGeofenceIds(p: LngLat): Promise<Set<string> | null> {
  if (!(await hasGeofenceGeog())) return null;
  const rows = await db.execute<{ id: string }>(sql`select id from geofences where active and ST_DWithin(geog, ST_SetSRID(ST_MakePoint(${p[0]}, ${p[1]}), 4326)::geography, 500)`);
  return new Set(rows.map((r) => String(r.id)));
}
const nearBbox = (z: GeofenceRow, p: LngLat) => { const [a, b, c, d] = z.bbox; const pad = 0.01; return p[0] >= a - pad && p[0] <= c + pad && p[1] >= b - pad && p[1] <= d + pad; };

/* ---------------- per fix ---------------- */
/** Runs every zone check for one fresh fix of a live trip. Never throws (a geofence problem must not stop ingest). */
export async function evaluateZones(trip: Trip, fix: Fix): Promise<{ events: number; departed: boolean }> {
  try { return await evaluate(trip, fix); } catch (e) { console.error("[geofence] evaluate failed", e); return { events: 0, departed: false }; }
}

async function evaluate(trip: Trip, fix: Fix) {
  const s = await getSettings();
  const p: LngLat = [fix.lon, fix.lat];
  const rows = await db.select().from(schema.zoneState).where(eq(schema.zoneState.vehicleId, trip.vehicleId));
  const byKey = new Map(rows.map((r) => [r.zoneKey, r]));
  let events = 0, departed = false;

  // Origin park: auto-departure for a boarding trip.
  if (trip.status === "boarding" && s.autoDepart && trip.parkId) {
    const [park] = await db.select().from(schema.parks).where(eq(schema.parks.id, trip.parkId));
    if (park) {
      const key = `p:${park.id}`;
      const prevRow = byKey.get(key);
      const prev = prevRow && prevRow.tripId === trip.id ? toState(prevRow, fix.at) : { ...EMPTY_STATE };
      const r = stepPark(prev, { at: fix.at, depthM: parkDepthM(park, p) });
      if (r.changed) await persist(key, trip.vehicleId, trip.id, r.state, !!prevRow);
      const exit = r.events.find((e) => e.type === "exit");
      if (exit) { events++; departed = await autoDepart(trip, park, exit, p); }
    }
  }
  if (trip.status !== "departed") return { events, departed };
  const priv = trip.kind === "private";
  if (priv && !s.privateGeofences) return { events, departed };

  // Custom geofences. Private trips: only no-go and restricted zones (watch and custom zones are operator tools).
  if (s.geofencesEnabled) {
    const zones = (await activeGeofences()).filter((z) => zoneAppliesTo(z, trip) && (!priv || (PRIVATE_ZONE_KINDS as readonly string[]).includes(z.kind)));
    const near = zones.length ? await nearbyGeofenceIds(p) : null;
    for (const z of zones) {
      const key = `g:${z.id}`;
      const row = byKey.get(key);
      const live = row && (row.inside || row.pending);
      if (!live && !(near ? near.has(z.id) : nearBbox(z, p))) continue;
      const prev = toState(row, fix.at);
      const r = stepZone(prev, { at: fix.at, depthM: zoneDepthM(z, p) }, { ...marginsFor(z), dwellMin: z.dwellMin });
      if (!r.changed) continue;
      await persist(key, trip.vehicleId, trip.id, r.state, !!row);
      for (const ev of r.events) { events++; await (priv ? privateGeofenceEvent(z, trip, ev, p) : geofenceEvent(z, trip, ev, p)); }
    }
  }

  // Advisory and risk-zone warnings for the driver (or, on a private trip, the traveller).
  if (priv || s.zoneWarnings) {
    for (const w of await warnZones(fix.at)) {
      const row = byKey.get(w.key);
      const depth = w.depth(p);
      if (!row && depth < WARN_MARGINS.enterM) continue;
      const r = stepZone(toState(row, fix.at), { at: fix.at, depthM: depth }, WARN_MARGINS);
      if (!r.changed) continue;
      await persist(w.key, trip.vehicleId, trip.id, r.state, !!row);
      for (const ev of r.events) { events++; await (priv ? privateWarnZoneEvent(w, trip, ev, p) : warnZoneEvent(w, trip, ev, p)); }
    }
  }
  if (events) { const { publishLive } = await import("@/lib/bus"); await publishLive("zone", { tripId: trip.id }).catch(() => {}); }
  return { events, departed };
}

/* ---------------- events ---------------- */
async function logEvent(v: typeof schema.zoneEvents.$inferInsert) {
  const [row] = await db.insert(schema.zoneEvents).values(v).returning();
  return row;
}

const EVENT_WORD = { enter: "entered", exit: "left", dwell: "stayed in" } as const;

export async function geofenceEvent(z: GeofenceRow, trip: Trip, ev: ZoneStepEvent, p: LngLat | null) {
  const outcome = outcomeFor(z, ev);
  const kindLabel = isZoneKind(z.kind) ? ZONE_KIND_LABEL[z.kind] : "Zone";
  const row = await logEvent({
    zoneType: "geofence", geofenceId: z.id, zoneRef: z.id, zoneName: z.name, zoneKind: z.kind, tenantId: trip.tenantId, vehicleId: trip.vehicleId, tripId: trip.id,
    event: ev.type, at: ev.at, lat: p?.[1] ?? trip.lastLat, lon: p?.[0] ?? trip.lastLon, dwellMin: ev.dwellMin ?? null, outcome,
  });
  if (outcome === "alarm") {
    const { raiseIncident } = await import("@/lib/incidents");
    const { incident } = await raiseIncident({
      tripId: trip.id, vehicleId: trip.vehicleId, tenantId: trip.tenantId, trigger: "geofence", severity: z.severity, lat: row.lat, lon: row.lon,
      data: { zone: z.name, zoneId: z.id, kind: z.kind, event: ev.type, dwellMin: ev.dwellMin ?? null, note: `Vehicle ${EVENT_WORD[ev.type]} ${kindLabel.toLowerCase()} “${z.name}”${ev.dwellMin ? ` for ${ev.dwellMin} min` : ""}.` },
    });
    await db.update(schema.zoneEvents).set({ incidentId: incident.id }).where(eq(schema.zoneEvents.id, row.id));
    // Entering a no-go or restricted zone also tells the driver.
    if (ev.type === "enter" && (z.kind === "no_go" || z.kind === "restricted")) await warnDriver(trip, row.id, `g:${z.id}`, zoneWarningText({ type: "geofence", name: z.name, kindLabel }), { keepOutcome: true });
  }
  return row;
}

async function warnZoneEvent(w: WarnZone, trip: Trip, ev: ZoneStepEvent, p: LngLat) {
  const row = await logEvent({
    zoneType: w.type, zoneRef: w.id, zoneName: w.name, zoneKind: w.type === "corridor" ? "risk_zone" : "advisory", tenantId: trip.tenantId, vehicleId: trip.vehicleId, tripId: trip.id,
    event: ev.type, at: ev.at, lat: p[1], lon: p[0], outcome: "logged",
  });
  if (ev.type === "enter") await warnDriver(trip, row.id, w.key, zoneWarningText({ type: w.type, name: w.name, kindLabel: w.kindLabel }));
}

/** Driver banner (Acknowledge; SMS after 2 minutes via the proximity tick). Rate-limited per driver and per zone. */
async function warnDriver(trip: Trip, eventId: string, zoneKey: string, body: string, opts: { keepOutcome?: boolean } = {}) {
  const set = async (outcome: string, messageId?: string) => { await db.update(schema.zoneEvents).set(opts.keepOutcome ? { messageId: messageId ?? null } : { outcome, messageId: messageId ?? null }).where(eq(schema.zoneEvents.id, eventId)); };
  if (!trip.driverUserId) { await set("no_driver"); return; }
  if (!(await allowShared(`zone-warn:${zoneKey}:${trip.vehicleId}`, 1, ZONE_WARN_COOLDOWN_MS)) || !(await allowShared(`zone-drv:${trip.driverUserId}`, ZONE_WARN_PER_10_MIN, 10 * 60_000))) { await set("suppressed"); return; }
  const [m] = await db.insert(schema.messages).values({
    threadId: eventId, tenantId: trip.tenantId, tripId: trip.id, fromUserId: null, toUserId: trip.driverUserId, scope: "zone", body, ackRequired: true,
  }).returning({ id: schema.messages.id });
  await set("warned", m.id);
}

/* ---------------- private trips: the traveller is warned in the passenger app ---------------- */
async function privateGeofenceEvent(z: GeofenceRow, trip: Trip, ev: ZoneStepEvent, p: LngLat | null) {
  const outcome = outcomeFor(z, ev);
  const d = privateZoneDecision(z.kind, outcome, ev.type);
  const kindLabel = isZoneKind(z.kind) ? ZONE_KIND_LABEL[z.kind] : "Zone";
  const row = await logEvent({
    zoneType: "geofence", geofenceId: z.id, zoneRef: z.id, zoneName: z.name, zoneKind: z.kind, tenantId: trip.tenantId, vehicleId: trip.vehicleId, tripId: trip.id,
    event: ev.type, at: ev.at, lat: p?.[1] ?? trip.lastLat, lon: p?.[0] ?? trip.lastLon, dwellMin: ev.dwellMin ?? null, outcome: d.alarm ? "alarm" : d.warn ? "warned" : outcome === "alarm" ? "logged" : outcome,
  });
  let incidentId: string | null = null;
  if (d.alarm) {
    const { raiseIncident } = await import("@/lib/incidents");
    const { incident } = await raiseIncident({
      tripId: trip.id, vehicleId: trip.vehicleId, tenantId: trip.tenantId, trigger: "geofence", severity: z.severity, lat: row.lat, lon: row.lon,
      data: { zone: z.name, zoneId: z.id, kind: z.kind, event: ev.type, private: true, dwellMin: ev.dwellMin ?? null, note: `Private car ${EVENT_WORD[ev.type]} ${kindLabel.toLowerCase()} “${z.name}”${ev.dwellMin ? ` for ${ev.dwellMin} min` : ""}.` },
    });
    incidentId = incident.id;
    await db.update(schema.zoneEvents).set({ incidentId }).where(eq(schema.zoneEvents.id, row.id));
  }
  if (d.warn) await warnTraveller(trip, row.id, `g:${z.id}`, { type: "geofence", name: z.name, kind: z.kind, kindLabel, severity: z.severity }, incidentId);
  return row;
}

async function privateWarnZoneEvent(w: WarnZone, trip: Trip, ev: ZoneStepEvent, p: LngLat) {
  const row = await logEvent({
    zoneType: w.type, zoneRef: w.id, zoneName: w.name, zoneKind: w.type === "corridor" ? "risk_zone" : "advisory", tenantId: trip.tenantId, vehicleId: trip.vehicleId, tripId: trip.id,
    event: ev.type, at: ev.at, lat: p[1], lon: p[0], outcome: "logged",
  });
  if (ev.type === "enter") await warnTraveller(trip, row.id, w.key, { type: w.type, name: w.name, kind: w.type === "corridor" ? "risk_zone" : "advisory", kindLabel: w.kindLabel, severity: "medium" }, null);
}

/** Banner with Acknowledge in the passenger app. Same rate limits as driver warnings (per zone and car, and per trip). */
async function warnTraveller(trip: Trip, eventId: string, zoneKey: string, z: { type: "geofence" | "advisory" | "corridor"; name: string; kind: string; kindLabel: string; severity: "low" | "medium" | "high" }, incidentId: string | null) {
  const keep = !!incidentId; // a no-go alarm keeps its "alarm" outcome
  if (!(await allowShared(`zone-warn:${zoneKey}:${trip.vehicleId}`, 1, ZONE_WARN_COOLDOWN_MS)) || !(await allowShared(`zone-trv:${trip.id}`, ZONE_WARN_PER_10_MIN, 10 * 60_000))) {
    if (!keep) await db.update(schema.zoneEvents).set({ outcome: "suppressed" }).where(eq(schema.zoneEvents.id, eventId));
    return null;
  }
  const now = new Date();
  const [a] = await db.insert(schema.travellerAlerts).values({
    tripId: trip.id, tenantId: trip.tenantId, zoneEventId: eventId, zoneKey, zoneType: z.type, zoneName: z.name, zoneKind: z.kind, severity: z.severity,
    body: travellerWarningText({ type: z.type, name: z.name, kindLabel: z.kindLabel }),
    // A no-go zone has already alerted the control room, so it is never escalated again.
    escalatedAt: incidentId ? now : null, incidentId,
  }).returning({ id: schema.travellerAlerts.id });
  if (!keep) await db.update(schema.zoneEvents).set({ outcome: "warned" }).where(eq(schema.zoneEvents.id, eventId));
  return a.id;
}

/** The traveller tapped Acknowledge (own trip only; checked by the caller). */
export async function ackTravellerAlert(tripId: string, alertId: string): Promise<boolean> {
  const r = await db.update(schema.travellerAlerts).set({ ackAt: new Date() })
    .where(and(eq(schema.travellerAlerts.id, alertId), eq(schema.travellerAlerts.tripId, tripId), isNull(schema.travellerAlerts.ackAt))).returning({ id: schema.travellerAlerts.id, ev: schema.travellerAlerts.zoneEventId, inc: schema.travellerAlerts.incidentId });
  if (r[0]?.ev && !r[0].inc) await db.update(schema.zoneEvents).set({ outcome: "acknowledged" }).where(eq(schema.zoneEvents.id, r[0].ev));
  return r.length > 0;
}

/** Warnings still waiting for the traveller's Acknowledge (newest first). */
export async function openTravellerAlerts(tripId: string) {
  return db.select({ id: schema.travellerAlerts.id, body: schema.travellerAlerts.body, zoneName: schema.travellerAlerts.zoneName, zoneType: schema.travellerAlerts.zoneType, zoneKind: schema.travellerAlerts.zoneKind, severity: schema.travellerAlerts.severity, createdAt: schema.travellerAlerts.createdAt, escalated: sql<boolean>`${schema.travellerAlerts.escalatedAt} is not null` })
    .from(schema.travellerAlerts).where(and(eq(schema.travellerAlerts.tripId, tripId), isNull(schema.travellerAlerts.ackAt))).orderBy(sql`${schema.travellerAlerts.createdAt} desc`).limit(5);
}

/** Worker tick: an unacknowledged traveller warning becomes a geofence alarm for the control room. */
export async function escalateTravellerAlerts(now = new Date()): Promise<number> {
  const due = await db.select({ a: schema.travellerAlerts, t: schema.trips }).from(schema.travellerAlerts)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.travellerAlerts.tripId))
    .where(and(isNull(schema.travellerAlerts.ackAt), isNull(schema.travellerAlerts.escalatedAt), sql`${schema.travellerAlerts.createdAt} < ${new Date(now.getTime() - PRIVATE_ACK_MS).toISOString()}`))
    .limit(100);
  let n = 0;
  for (const { a, t } of due) {
    const claimed = await db.update(schema.travellerAlerts).set({ escalatedAt: now }).where(and(eq(schema.travellerAlerts.id, a.id), isNull(schema.travellerAlerts.escalatedAt), isNull(schema.travellerAlerts.ackAt))).returning({ id: schema.travellerAlerts.id });
    if (!claimed.length || t.status !== "departed") continue;
    const { raiseIncident } = await import("@/lib/incidents");
    const { incident } = await raiseIncident({
      tripId: t.id, vehicleId: t.vehicleId, tenantId: t.tenantId, trigger: "geofence", severity: a.severity === "high" ? "high" : "medium", lat: t.lastLat, lon: t.lastLon,
      data: { zone: a.zoneName, kind: a.zoneKind, event: "enter", private: true, unacknowledged: true, note: `Private traveller did not acknowledge the warning for “${a.zoneName}” within ${Math.round(PRIVATE_ACK_MS / 60_000)} minutes.` },
    });
    await db.update(schema.travellerAlerts).set({ incidentId: incident.id }).where(eq(schema.travellerAlerts.id, a.id));
    if (a.zoneEventId) await db.update(schema.zoneEvents).set({ outcome: "unacknowledged", incidentId: incident.id }).where(eq(schema.zoneEvents.id, a.zoneEventId));
    n++;
  }
  return n;
}

/** The vehicle left the origin park while boarding: depart the trip if the clerk's release checks pass, else alert. */
async function autoDepart(trip: Trip, park: typeof schema.parks.$inferSelect, ev: ZoneStepEvent, p: LngLat): Promise<boolean> {
  const { departureGate } = await import("@/lib/departure");
  const gate = await departureGate(trip);
  const base = { zoneType: "park", zoneRef: park.id, zoneName: park.name, zoneKind: "origin_park", tenantId: trip.tenantId, vehicleId: trip.vehicleId, tripId: trip.id, event: "depart", at: ev.at, lat: p[1], lon: p[0] } as const;
  if (gate.error) {
    const row = await logEvent({ ...base, outcome: "not_released" });
    const { raiseIncident } = await import("@/lib/incidents");
    const { incident } = await raiseIncident({ tripId: trip.id, vehicleId: trip.vehicleId, tenantId: trip.tenantId, trigger: "geofence", severity: "medium", lat: p[1], lon: p[0], data: { zone: park.name, event: "depart", note: `Vehicle left ${park.name} without being released: ${gate.error}` } });
    await db.update(schema.zoneEvents).set({ incidentId: incident.id }).where(eq(schema.zoneEvents.id, row.id));
    return false;
  }
  // Conditional on "boarding": a clerk who pressed Depart first wins and this does nothing.
  const moved = await db.update(schema.trips).set({ status: "departed", departedAt: ev.at, departedBy: "geofence" })
    .where(and(eq(schema.trips.id, trip.id), eq(schema.trips.status, "boarding"))).returning({ id: schema.trips.id });
  if (!moved.length) return false;
  await logEvent({ ...base, outcome: "departed" });
  const { closeManifest } = await import("@/lib/manifest");
  await closeManifest(trip.id, null, null).catch((e) => console.error("[geofence] manifest close failed", e));
  const { audit } = await import("@/lib/audit");
  await audit(null, "trip_depart_geofence", "trip", trip.id, park.name, null);
  const { publishLive } = await import("@/lib/bus");
  await publishLive("trip", { tripId: trip.id }).catch(() => {});
  return true;
}

/* ---------------- worker tick ---------------- */
/** Dwell timers for vehicles that stay inside a zone without new fixes crossing the threshold. */
export async function runGeofenceTick(now = new Date()) {
  const s = await getSettings();
  if (!s.geofencesEnabled) return 0;
  const zones = await activeGeofences();
  const dwellZones = zones.filter((z) => z.dwellMin && z.dwellMin > 0);
  if (!dwellZones.length) return 0;
  const byId = new Map(dwellZones.map((z) => [`g:${z.id}`, z]));
  const rows = await db.select({ st: schema.zoneState, t: schema.trips }).from(schema.zoneState)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.zoneState.tripId))
    .where(and(eq(schema.zoneState.inside, true), isNull(schema.zoneState.dwellAlertedAt), inArray(schema.zoneState.zoneKey, [...byId.keys()]), eq(schema.trips.status, "departed")));
  let n = 0;
  for (const { st, t } of rows) {
    const z = byId.get(st.zoneKey)!;
    const state = toState(st, now);
    const mins = dwellDue(state, now, z.dwellMin);
    if (!mins) continue;
    const claimed = await db.update(schema.zoneState).set({ dwellAlertedAt: now, updatedAt: now })
      .where(and(eq(schema.zoneState.zoneKey, st.zoneKey), eq(schema.zoneState.vehicleId, st.vehicleId), isNull(schema.zoneState.dwellAlertedAt))).returning({ k: schema.zoneState.zoneKey });
    if (!claimed.length) continue;
    await geofenceEvent(z, t, { type: "dwell", at: now, dwellMin: mins }, t.lastLon != null && t.lastLat != null ? [t.lastLon, t.lastLat] : null);
    n++;
  }
  return n;
}

/** Forget zone state for trips that ended (arrived or cancelled), so the next trip starts clean. */
export async function pruneZoneState() {
  await db.execute(sql`delete from zone_state z using trips t where t.id = z.trip_id and t.status in ('arrived','cancelled')`);
  await db.delete(schema.zoneState).where(or(isNull(schema.zoneState.tripId), sql`${schema.zoneState.updatedAt} < now() - interval '2 days'`));
}
