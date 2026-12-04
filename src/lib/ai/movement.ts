import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { RouteBin } from "@/db/schema";
import { nearestOnPath, type LngLat } from "@/lib/geo";
import { nearestTown } from "@/lib/towns";
import { aiOn, getAiSettings } from "./config";

/**
 * Statistical route model (no LLM). For each route it learns, from past trips' positions, the normal speed (median and MAD) and
 * how often vehicles are stopped in each of 20 stretches of the route, plus past journey durations. Live trips are compared with
 * that: a stop where vehicles rarely stop, or a speed far from normal, raises a soft "unusual movement" advisory for the control
 * room. Advisories are never incidents and never reach the public map or agencies.
 */
export const BINS = 20;
const STOP_KPH = 3;

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
export const mad = (xs: number[]) => { const m = median(xs); return median(xs.map((x) => Math.abs(x - m))); };

export function buildProfile(samples: { progress: number; speed: number }[]): RouteBin[] {
  const bins: number[][] = Array.from({ length: BINS }, () => []);
  for (const s of samples) bins[Math.min(BINS - 1, Math.max(0, Math.floor(s.progress * BINS)))]!.push(s.speed);
  return bins.map((b) => ({ n: b.length, medianKph: Math.round(median(b.filter((x) => x >= STOP_KPH)) * 10) / 10, madKph: Math.round(mad(b.filter((x) => x >= STOP_KPH)) * 10) / 10, stopShare: b.length ? Math.round((b.filter((x) => x < STOP_KPH).length / b.length) * 1000) / 1000 : 0 }));
}

/** Rebuilds profiles for routes with recent arrived trips (worker, every 30 minutes). */
export async function learnRouteProfiles(days = 60, maxTripsPerRoute = 60) {
  const routes = await db.select().from(schema.routes).where(eq(schema.routes.active, true));
  let n = 0;
  for (const r of routes) {
    const trips = await db.select({ id: schema.trips.id, dep: schema.trips.departedAt, arr: schema.trips.arrivedAt }).from(schema.trips)
      .where(and(eq(schema.trips.routeId, r.id), eq(schema.trips.status, "arrived"), gt(schema.trips.scheduledAt, new Date(Date.now() - days * 86_400_000))))
      .orderBy(sql`${schema.trips.scheduledAt} desc`).limit(maxTripsPerRoute);
    if (!trips.length) continue;
    const durations = trips.filter((t) => t.dep && t.arr).map((t) => Math.round((t.arr!.getTime() - t.dep!.getTime()) / 60_000)).filter((m) => m > 5 && m < 72 * 60);
    const pos = await db.select({ lat: schema.positions.lat, lon: schema.positions.lon, speed: schema.positions.speedKph }).from(schema.positions)
      .where(inArray(schema.positions.tripId, trips.map((t) => t.id))).limit(50_000);
    const path = r.path as LngLat[];
    const samples = pos.filter((p) => p.speed != null).map((p) => ({ progress: nearestOnPath([p.lon, p.lat], path).progress, speed: p.speed! }));
    const profile = buildProfile(samples);
    await db.insert(schema.routeProfiles).values({ routeId: r.id, trips: trips.length, samples: samples.length, profile, durations })
      .onConflictDoUpdate({ target: schema.routeProfiles.routeId, set: { trips: trips.length, samples: samples.length, profile, durations, updatedAt: new Date() } });
    n++;
  }
  return n;
}

export type MovementFinding = { kind: "stop" | "slow" | "fast"; score: number; explanation: string };

/** Pure scoring of one live trip against its route profile. */
export function scoreMovement(a: { progress: number | null; recentSpeeds: number[]; stoppedMin: number | null; near: string }, p: { trips: number; profile: RouteBin[] }, s: { anomalyZ: number; anomalyMinTrips: number; anomalyStopMin: number }): MovementFinding | null {
  if (p.trips < s.anomalyMinTrips || a.progress == null) return null;
  const idx = Math.min(BINS - 1, Math.max(0, Math.floor(a.progress * BINS)));
  const bin = p.profile[idx];
  if (!bin || bin.n < 5) return null;
  const pct = Math.round(a.progress * 100);
  if (a.stoppedMin != null && a.stoppedMin >= s.anomalyStopMin) {
    if (bin.stopShare < 0.15) {
      const score = Math.round((1 - bin.stopShare) * Math.min(3, a.stoppedMin / s.anomalyStopMin) * 100) / 100;
      return { kind: "stop", score, explanation: `Stopped ${Math.round(a.stoppedMin)} min near ${a.near} (${pct}% of the route). On ${p.trips} past trips vehicles were stopped here only ${Math.round(bin.stopShare * 100)}% of the time.` };
    }
    return null;
  }
  const moving = a.recentSpeeds.filter((x) => x >= STOP_KPH);
  if (moving.length < 3 || !bin.medianKph) return null;
  const cur = median(moving);
  const spread = 1.4826 * bin.madKph + 5;
  const z = (cur - bin.medianKph) / spread;
  if (z <= -s.anomalyZ) return { kind: "slow", score: Math.round(-z * 100) / 100, explanation: `Moving at about ${Math.round(cur)} km/h near ${a.near} (${pct}% of the route); usual here is ${Math.round(bin.medianKph)} ± ${Math.round(spread)} km/h over ${p.trips} past trips.` };
  if (z >= s.anomalyZ) return { kind: "fast", score: Math.round(z * 100) / 100, explanation: `Moving at about ${Math.round(cur)} km/h near ${a.near} (${pct}% of the route); usual here is ${Math.round(bin.medianKph)} ± ${Math.round(spread)} km/h over ${p.trips} past trips.` };
  return null;
}

/** Worker: scores departed trips, opens or updates advisories, clears ones that went back to normal. */
export async function runMovementTick(now = new Date()) {
  if (!(await aiOn("routeAnomaly"))) return { opened: 0, cleared: 0 };
  const s = await getAiSettings();
  const live = await db.select({ t: schema.trips, p: schema.routeProfiles }).from(schema.trips).innerJoin(schema.routeProfiles, eq(schema.routeProfiles.routeId, schema.trips.routeId))
    .where(eq(schema.trips.status, "departed"));
  let opened = 0, cleared = 0;
  const seen = new Set<string>();
  for (const { t, p } of live) {
    if (!t.lastFixAt || now.getTime() - t.lastFixAt.getTime() > 20 * 60_000) continue; // silence is the signal-loss rule's job
    const recent = await db.select({ s: schema.positions.speedKph }).from(schema.positions)
      .where(and(eq(schema.positions.tripId, t.id), gt(schema.positions.at, new Date(now.getTime() - 15 * 60_000)))).limit(200);
    const near = t.lastLat != null && t.lastLon != null ? nearestTown([t.lastLon, t.lastLat]).name : "the route";
    const f = scoreMovement({ progress: t.progress, recentSpeeds: [...recent.map((r) => r.s ?? 0), ...(t.lastSpeedKph != null ? [t.lastSpeedKph] : [])], stoppedMin: t.stoppedSince ? (now.getTime() - t.stoppedSince.getTime()) / 60_000 : null, near }, p, s);
    if (!f) continue;
    seen.add(`${t.id}|${f.kind}`);
    const [cur] = await db.select().from(schema.movementAdvisories).where(and(eq(schema.movementAdvisories.tripId, t.id), eq(schema.movementAdvisories.kind, f.kind), isNull(schema.movementAdvisories.clearedAt)));
    if (cur) await db.update(schema.movementAdvisories).set({ score: f.score, explanation: f.explanation, updatedAt: now }).where(eq(schema.movementAdvisories.id, cur.id));
    else { await db.insert(schema.movementAdvisories).values({ tripId: t.id, tenantId: t.tenantId, kind: f.kind, score: f.score, explanation: f.explanation }).onConflictDoNothing(); opened++; }
  }
  const open = await db.select().from(schema.movementAdvisories).where(isNull(schema.movementAdvisories.clearedAt));
  for (const a of open) {
    if (seen.has(`${a.tripId}|${a.kind}`)) continue;
    await db.update(schema.movementAdvisories).set({ clearedAt: now }).where(eq(schema.movementAdvisories.id, a.id));
    cleared++;
  }
  if (opened || cleared) { try { const { publishLive } = await import("@/lib/bus"); await publishLive("movement", {}); } catch { /* best effort */ } }
  return { opened, cleared };
}

/** Open advisories for trips in scope (for the live snapshot). */
export async function openAdvisories(tripIds: string[]) {
  if (!tripIds.length) return [];
  return db.select().from(schema.movementAdvisories).where(and(inArray(schema.movementAdvisories.tripId, tripIds), isNull(schema.movementAdvisories.clearedAt)));
}

/* ---------------- ETA (statistical, staff only) ---------------- */

export type Eta = { at: string; from: string; to: string; basis: string };
/** Remaining time = median past duration × remaining share, adjusted by this trip's own pace so far. */
export function predictEta(a: { departedAt: Date; progress: number | null; expectedMinutes: number }, durations: number[], now = new Date()): Eta | null {
  const p = Math.max(0, Math.min(1, a.progress ?? 0));
  const elapsed = (now.getTime() - a.departedAt.getTime()) / 60_000;
  if (elapsed < 0) return null;
  const hist = durations.filter((d) => d > 0);
  const base = hist.length >= 3 ? median(hist) : a.expectedMinutes;
  const sorted = [...hist].sort((x, y) => x - y);
  const p80 = hist.length >= 3 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))]! : base * 1.15;
  const pace = p > 0.1 ? Math.max(0.7, Math.min(1.6, elapsed / (p * base))) : 1;
  const remaining = Math.max(0, base * (1 - p) * pace);
  const spread = Math.max(10, (p80 - base) * (1 - p) + 10);
  const at = new Date(now.getTime() + remaining * 60_000);
  return { at: at.toISOString(), from: new Date(at.getTime() - spread * 60_000 * 0.5).toISOString(), to: new Date(at.getTime() + spread * 60_000).toISOString(), basis: hist.length >= 3 ? `${hist.length} past trips` : "route estimate" };
}
