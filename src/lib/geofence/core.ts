/**
 * Geofencing, the pure part (no database, unit-tested): zone geometry, the signed depth of a point in a zone, the active
 * time window, which vehicles a zone applies to, and the per-vehicle zone state machine that turns noisy GPS fixes into
 * clean enter / exit / dwell events.
 *
 * Jitter protection (hysteresis + debounce):
 *  - a vehicle only counts as inside once a fix is at least `enterM` inside the boundary, and only counts as outside again
 *    once a fix is at least `exitM` beyond it. Fixes in the band between change nothing;
 *  - a change needs `confirm` consecutive fixes on the same side (default 2). The event time is the first of them;
 *  - late or replayed fixes (older than the last one seen) never change state and never alert.
 */
import { distanceToPath, haversineM, pointInPolygon, polygonAreaM2, type LngLat } from "@/lib/geo";
import { circleRing } from "@/lib/mapTools";

export const ZONE_KINDS = ["no_go", "restricted", "watch", "custom"] as const;
export type ZoneKind = (typeof ZONE_KINDS)[number];
export const ZONE_KIND_LABEL: Record<ZoneKind, string> = { no_go: "No-go zone", restricted: "Restricted zone", watch: "Watch zone", custom: "Custom zone" };
export const ZONE_KIND_COLOR: Record<ZoneKind, string> = { no_go: "#E5484D", restricted: "#F59E3B", watch: "#4EA8FF", custom: "#A78BFA" };
export const ZONE_ACTIONS = ["alarm", "notify"] as const;
export type ZoneAction = (typeof ZONE_ACTIONS)[number];
export const APPLIES = ["all", "operator", "route"] as const;
export type Applies = (typeof APPLIES)[number];
export const isZoneKind = (k: unknown): k is ZoneKind => typeof k === "string" && (ZONE_KINDS as readonly string[]).includes(k);

/** No-go and restricted zones raise an alarm; watch zones only notify the control room; custom zones use the chosen action. */
export function actionFor(kind: ZoneKind, chosen?: ZoneAction | null): ZoneAction {
  if (kind === "no_go" || kind === "restricted") return "alarm";
  if (kind === "watch") return "notify";
  return chosen === "alarm" ? "alarm" : "notify";
}

export interface ZoneGeom { shape: "polygon" | "circle" | "area"; ring: LngLat[]; centerLon: number; centerLat: number; radiusM: number | null; bbox: [number, number, number, number] }

const r6 = (p: LngLat): LngLat => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];
function bboxOf(pts: LngLat[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}
/** Generous box around Nigeria: zones must lie inside it. */
const NG_BOX: [number, number, number, number] = [1.5, 3.0, 16.0, 15.0];
export const ZONE_LIMITS = { minRadiusM: 50, maxRadiusM: 100_000, maxVertices: 5000, maxAreaKm2: 120_000 } as const;

/** Builds and validates a zone outline from a drawn polygon, a drawn circle, or a picked boundary ring. */
export function buildZoneGeom(input: { shape: "polygon"; ring: LngLat[] } | { shape: "circle"; center: LngLat; radiusM: number } | { shape: "area"; ring: LngLat[] }):
  { ok: true; geom: ZoneGeom; areaM2: number } | { ok: false; error: string } {
  let ring: LngLat[], center: LngLat, radiusM: number | null = null;
  if (input.shape === "circle") {
    if (!Number.isFinite(input.radiusM) || !Array.isArray(input.center)) return { ok: false, error: "Draw a circle on the map." };
    radiusM = Math.round(Math.min(ZONE_LIMITS.maxRadiusM, Math.max(ZONE_LIMITS.minRadiusM, input.radiusM)));
    center = r6(input.center);
    ring = circleRing(center, radiusM, 64).map(r6);
  } else {
    ring = (input.ring ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(r6);
    if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring = ring.slice(0, -1);
    if (ring.length < 3) return { ok: false, error: "A zone needs at least 3 corners." };
    if (ring.length > ZONE_LIMITS.maxVertices) return { ok: false, error: "That outline is too detailed." };
    const bb = bboxOf(ring);
    center = r6([(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2]);
  }
  const bbox = bboxOf(ring);
  if (bbox[0] < NG_BOX[0] || bbox[2] > NG_BOX[2] || bbox[1] < NG_BOX[1] || bbox[3] > NG_BOX[3]) return { ok: false, error: "Zones must be inside Nigeria." };
  const areaM2 = radiusM != null ? Math.PI * radiusM * radiusM : polygonAreaM2(ring);
  if (!(areaM2 > 100)) return { ok: false, error: "That zone is empty." };
  if (areaM2 / 1e6 > ZONE_LIMITS.maxAreaKm2) return { ok: false, error: "That zone is too large (up to 120,000 km²)." };
  return { ok: true, areaM2, geom: { shape: input.shape, ring, centerLon: center[0], centerLat: center[1], radiusM, bbox } };
}

/** GeoJSON geometry text for the optional PostGIS column (ring closed). */
export const zoneGeoJSON = (ring: LngLat[]) => JSON.stringify({ type: "Polygon", coordinates: [[...ring, ring[0]]] });

/**
 * Signed depth in metres: positive = inside, by that far from the edge; negative = outside, by that far.
 * Points well clear of the bounding box return a cheap lower bound (enough for the state machine).
 */
export function zoneDepthM(z: Pick<ZoneGeom, "ring" | "radiusM" | "centerLon" | "centerLat" | "bbox"> & { shape: string }, p: LngLat): number {
  if (z.shape === "circle" && z.radiusM) return z.radiusM - haversineM([z.centerLon, z.centerLat], p);
  const [x0, y0, x1, y1] = z.bbox;
  const pad = 0.02; // about 2 km
  if (p[0] < x0 - pad || p[0] > x1 + pad || p[1] < y0 - pad || p[1] > y1 + pad) {
    const cx = Math.min(x1, Math.max(x0, p[0])), cy = Math.min(y1, Math.max(y0, p[1]));
    return -haversineM([cx, cy], p);
  }
  const edge = distanceToPath(p, [...z.ring, z.ring[0]]).distanceM;
  return pointInPolygon(p, z.ring) ? edge : -edge;
}

/** Hysteresis margins for a zone: small zones get a smaller "inside" margin so a vehicle can still register inside. */
export function marginsFor(z: { shape: string; radiusM: number | null; ring: LngLat[] }, base = { enterM: 25, exitM: 60 }) {
  const size = z.shape === "circle" && z.radiusM ? z.radiusM : Math.sqrt(Math.max(1, polygonAreaM2(z.ring))) / 2;
  return { enterM: Math.max(5, Math.min(base.enterM, size / 4)), exitM: base.exitM };
}

/** Minutes after midnight in Africa/Lagos (UTC+1, no daylight saving). */
export const lagosMinute = (d: Date) => (d.getUTCHours() * 60 + d.getUTCMinutes() + 60) % 1440;
/** Whether a zone is active at a moment. A window that wraps midnight (22:00–05:00) works; null = always active. */
export function zoneActiveAt(z: { active?: boolean; activeFromMin: number | null; activeToMin: number | null }, at: Date): boolean {
  if (z.active === false) return false;
  if (z.activeFromMin == null || z.activeToMin == null || z.activeFromMin === z.activeToMin) return true;
  const m = lagosMinute(at);
  return z.activeFromMin < z.activeToMin ? m >= z.activeFromMin && m < z.activeToMin : m >= z.activeFromMin || m < z.activeToMin;
}
export const hhmm = (min: number | null) => (min == null ? "" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
export function parseHhmm(s: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return h >= 0 && h < 24 && mi >= 0 && mi < 60 ? h * 60 + mi : null;
}
export const windowLabel = (z: { activeFromMin: number | null; activeToMin: number | null }) =>
  z.activeFromMin == null || z.activeToMin == null ? "Always" : `${hhmm(z.activeFromMin)}–${hhmm(z.activeToMin)} WAT`;

/**
 * Whether a zone applies to a trip. An operator's own zone only ever applies to that operator's vehicles;
 * a platform zone (tenantId null) applies to all vehicles, one operator's, or one route's.
 */
export function zoneAppliesTo(z: { tenantId: string | null; appliesTo: string; appliesTenantId: string | null; appliesRouteId: string | null }, trip: { tenantId: string; routeId: string }): boolean {
  if (z.tenantId && z.tenantId !== trip.tenantId) return false;
  if (z.appliesTo === "operator") return !!z.appliesTenantId && z.appliesTenantId === trip.tenantId;
  if (z.appliesTo === "route") return !!z.appliesRouteId && z.appliesRouteId === trip.routeId;
  return true;
}

/* ---------------- state machine ---------------- */
export interface ZoneState { inside: boolean; enteredAt: Date | null; pending: "in" | "out" | null; pendingCount: number; pendingSince: Date | null; lastFixAt: Date | null; dwellAlertedAt: Date | null }
export const EMPTY_STATE: ZoneState = { inside: false, enteredAt: null, pending: null, pendingCount: 0, pendingSince: null, lastFixAt: null, dwellAlertedAt: null };
export interface ZoneSample { at: Date; depthM: number; late?: boolean }
export interface StepConfig { enterM: number; exitM: number; confirm?: number; dwellMin?: number | null; maxGapMs?: number }
export type ZoneEventType = "enter" | "exit" | "dwell";
export interface ZoneStepEvent { type: ZoneEventType; at: Date; dwellMin?: number }

/** One fix through the state machine. Returns the next state (unchanged for late fixes) and any events. */
export function stepZone(prev: ZoneState, s: ZoneSample, cfg: StepConfig): { state: ZoneState; events: ZoneStepEvent[]; changed: boolean } {
  if (s.late || (prev.lastFixAt && s.at.getTime() <= prev.lastFixAt.getTime())) return { state: prev, events: [], changed: false };
  const confirm = Math.max(1, cfg.confirm ?? 2);
  const maxGap = cfg.maxGapMs ?? 20 * 60_000;
  const st: ZoneState = { ...prev, lastFixAt: s.at };
  const events: ZoneStepEvent[] = [];
  const want: "in" | "out" | null = !prev.inside && s.depthM >= cfg.enterM ? "in" : prev.inside && s.depthM <= -cfg.exitM ? "out" : null;
  if (!want) { st.pending = null; st.pendingCount = 0; st.pendingSince = null; }
  else {
    const continues = prev.pending === want && prev.lastFixAt && s.at.getTime() - prev.lastFixAt.getTime() <= maxGap;
    st.pending = want;
    st.pendingCount = continues ? prev.pendingCount + 1 : 1;
    st.pendingSince = continues && prev.pendingSince ? prev.pendingSince : s.at;
    if (st.pendingCount >= confirm) {
      const at = st.pendingSince!;
      if (want === "in") { st.inside = true; st.enteredAt = at; st.dwellAlertedAt = null; events.push({ type: "enter", at }); }
      else { st.inside = false; st.enteredAt = null; st.dwellAlertedAt = null; events.push({ type: "exit", at }); }
      st.pending = null; st.pendingCount = 0; st.pendingSince = null;
    }
  }
  const dwell = dwellDue(st, s.at, cfg.dwellMin ?? null);
  if (dwell) { st.dwellAlertedAt = s.at; events.push({ type: "dwell", at: s.at, dwellMin: dwell }); }
  return { state: st, events, changed: true };
}

/** Minutes inside when a dwell alert is due now (inside longer than dwellMin and not yet alerted for this visit), else 0. */
export function dwellDue(st: ZoneState, now: Date, dwellMin: number | null): number {
  if (!dwellMin || dwellMin <= 0 || !st.inside || !st.enteredAt || st.dwellAlertedAt) return 0;
  const mins = (now.getTime() - st.enteredAt.getTime()) / 60_000;
  return mins >= dwellMin ? Math.floor(mins) : 0;
}

/** What an event does: alarm, notify, or only logged (switched off for that event, or outside the active window). */
export type ZoneOutcome = "alarm" | "notified" | "logged" | "outside_hours";
export function outcomeFor(z: { kind: string; action: string; alertEnter: boolean; alertExit: boolean; dwellMin: number | null; active?: boolean; activeFromMin: number | null; activeToMin: number | null }, ev: ZoneStepEvent): ZoneOutcome {
  const wanted = ev.type === "enter" ? z.alertEnter : ev.type === "exit" ? z.alertExit : !!z.dwellMin;
  if (!wanted) return "logged";
  if (!zoneActiveAt(z, ev.at)) return "outside_hours";
  return actionFor(isZoneKind(z.kind) ? z.kind : "custom", z.action as ZoneAction) === "alarm" ? "alarm" : "notified";
}

/* ---------------- origin park (auto-departure) ---------------- */
/** Margins for the origin park: inside its radius counts as "at the park"; leaving needs 300 m beyond it and 3 fixes, so a trip to the fuel station across the road does not depart the trip. */
export const PARK_DEPART = { exitBeyondM: 300, confirm: 3, minRadiusM: 150 } as const;
export const parkDepthM = (park: { lon: number; lat: number; radiusM: number }, p: LngLat) => Math.max(park.radiusM, PARK_DEPART.minRadiusM) - haversineM([park.lon, park.lat], p);
/** Park step: the vehicle must first be seen inside the park (one fix is enough), then confirmed well outside it. */
export function stepPark(prev: ZoneState, s: ZoneSample) {
  return stepZone(prev, s, { enterM: 0, exitM: PARK_DEPART.exitBeyondM, confirm: prev.inside ? PARK_DEPART.confirm : 1, dwellMin: null });
}

/* ---------------- advisory shapes as zones (driver warnings) ---------------- */
/** Advisory drawings become zones: polygons as drawn, a road line as a 300 m band, a marker as a 500 m circle. */
export const ADVISORY_LINE_M = 300, ADVISORY_POINT_M = 500;
export function advisoryDepthM(features: { geometry: { type: string; coordinates: unknown } }[], p: LngLat): number {
  let best = -Infinity;
  for (const f of features) {
    const g = f.geometry;
    let d = -Infinity;
    if (g.type === "Polygon") { const ring = (g.coordinates as LngLat[][])[0] ?? []; if (ring.length >= 4) { const r = ring.slice(0, -1); const bb = bboxOf(r); d = zoneDepthM({ shape: "polygon", ring: r, radiusM: null, centerLon: 0, centerLat: 0, bbox: bb }, p); } }
    else if (g.type === "LineString") { const path = g.coordinates as LngLat[]; if (path.length >= 2) d = ADVISORY_LINE_M - distanceToPath(p, path).distanceM; }
    else if (g.type === "Point") d = ADVISORY_POINT_M - haversineM(g.coordinates as LngLat, p);
    if (d > best) best = d;
  }
  return best;
}

/** Driver banner text for entering a live advisory or risk zone. Plain, with no personal data. */
export function zoneWarningText(z: { type: "advisory" | "corridor" | "geofence"; name: string; kindLabel?: string | null }) {
  const what = z.type === "corridor" ? "a risk zone" : z.type === "geofence" ? (z.kindLabel ? `a ${z.kindLabel.toLowerCase()}` : "a restricted zone") : `an advisory area${z.kindLabel ? ` (${z.kindLabel.toLowerCase()})` : ""}`;
  return `Safe Corridor ALERT: you have entered ${what}: ${z.name}. Drive with care, keep doors locked, do not stop for strangers, and follow control room advice. Tap Acknowledge.`;
}

/* ---------------- private trips ---------------- */
/** Zone kinds that warn a private traveller (custom and watch zones are operator tools and do not apply to private cars). */
export const PRIVATE_ZONE_KINDS = ["no_go", "restricted"] as const;
/** An unacknowledged traveller warning goes to the control room after this long. */
export const PRIVATE_ACK_MS = 3 * 60_000;
/**
 * What a geofence event on a private trip does: `warn` = banner with Acknowledge in the passenger app; `alarm` = the control
 * room gets a geofence alarm straight away (no-go zones only). Restricted zones only warn; the room hears about them if the
 * warning is not acknowledged in time.
 */
export function privateZoneDecision(kind: string, outcome: ZoneOutcome, ev: ZoneEventType): { warn: boolean; alarm: boolean } {
  if (outcome !== "alarm" || !(PRIVATE_ZONE_KINDS as readonly string[]).includes(kind)) return { warn: false, alarm: false };
  if (ev === "enter") return { warn: true, alarm: kind === "no_go" };
  if (ev === "dwell") return { warn: false, alarm: kind === "no_go" };
  return { warn: false, alarm: false };
}
export function travellerWarningText(z: { type: "advisory" | "corridor" | "geofence"; name: string; kindLabel?: string | null }) {
  const what = z.type === "corridor" ? "a risk zone" : z.type === "geofence" ? (z.kindLabel ? `a ${z.kindLabel.toLowerCase()}` : "a restricted zone") : `an advisory area${z.kindLabel ? ` (${z.kindLabel.toLowerCase()})` : ""}`;
  return `You have entered ${what}: ${z.name}. Stay alert, keep doors locked and do not stop for strangers. Tap Acknowledge so we know you have seen this; if you do not, the 24/7 control room will check on you.`;
}
