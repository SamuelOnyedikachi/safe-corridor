import { distanceToPath, haversineM, pointInPolygon, type LngLat } from "./geo";
import { detour, type TrailPoint } from "./trail";
import type { TenantSettings } from "@/db/schema";

export type Trigger = "panic" | "duress" | "passenger_panic" | "crash" | "deviation" | "long_stop" | "signal_loss" | "tamper" | "breakdown" | "accident" | "missing_passenger" | "overdue" | "security" | "other" | "geofence";
export type Severity = "low" | "medium" | "high";

export const DEFAULTS: Required<TenantSettings> = { ackSeconds: 120, longStopMin: 20, signalLossMin: 15, deviationM: 1000, minVerification: 0, blockExpiredDocs: false };
/** Tenant rule values over the defaults. Blank or invalid saved values are ignored. `ackDefault` is the platform's default ack timer. */
export const settingsOf = (s: TenantSettings | null | undefined, ackDefault = DEFAULTS.ackSeconds): Required<TenantSettings> => {
  const out: Required<TenantSettings> = { ...DEFAULTS, ackSeconds: ackDefault };
  for (const [k, v] of Object.entries(s ?? {})) {
    if (!(k in out)) continue;
    if (k === "blockExpiredDocs") { if (typeof v === "boolean") out.blockExpiredDocs = v; continue; }
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && k !== "blockExpiredDocs") (out as Record<string, number | boolean>)[k] = v;
  }
  return out;
};

export const SEVERITY: Record<Trigger, Severity> = {
  panic: "high", duress: "high", passenger_panic: "high", crash: "high", tamper: "high",
  signal_loss: "high", deviation: "medium", long_stop: "medium",
  breakdown: "medium", accident: "high", missing_passenger: "high", overdue: "medium", security: "high", other: "medium", geofence: "medium",
};

export interface CorridorLike { id: string; name: string; severity: Severity; polygon: LngLat[]; signalLossMin: number; longStopMin: number; activeFromHour: number | null; activeToHour: number | null; active: boolean }
export interface ParkLike { lat: number; lon: number; radiusM: number }

/** Hour in Lagos (UTC+1, no DST). */
export const lagosHour = (d: Date) => (d.getUTCHours() + 1) % 24;

export function corridorActive(c: CorridorLike, at: Date) {
  if (!c.active) return false;
  if (c.activeFromHour == null || c.activeToHour == null) return true;
  const h = lagosHour(at);
  return c.activeFromHour <= c.activeToHour ? h >= c.activeFromHour && h < c.activeToHour : h >= c.activeFromHour || h < c.activeToHour;
}

export function corridorsAt(p: LngLat, corridors: CorridorLike[], at: Date) {
  return corridors.filter((c) => corridorActive(c, at) && c.polygon.length >= 3 && pointInPolygon(p, c.polygon));
}

export interface Fix { at: Date; lat: number; lon: number; speedKph?: number | null; heading?: number | null; event?: string | null }

export interface FixResult {
  offRouteM: number; progress: number; stoppedSince: Date | null; triggers: { trigger: Trigger; data: Record<string, unknown> }[];
}

/**
 * Rules that run on every fresh fix. Replayed backlog (late fixes) never raises deviation.
 * Deviation uses the detour rule on the recent trail (this fix plus the last few fresh ones), so one bad GPS fix cannot raise it.
 */
export function evaluateFix(input: { status: string; path: LngLat[]; bufferM: number; prevStoppedSince: Date | null; fix: Fix; late?: boolean; recent?: TrailPoint[] }): FixResult {
  const { fix } = input;
  const p: LngLat = [fix.lon, fix.lat];
  const d = distanceToPath(p, input.path);
  const triggers: FixResult["triggers"] = [];
  const moving = (fix.speedKph ?? 0) >= 3;
  const stoppedSince = moving ? null : input.prevStoppedSince ?? fix.at;
  if (input.status === "departed" && !input.late && d.distanceM > input.bufferM) {
    const det = detour(input.recent ?? [{ at: fix.at, lat: fix.lat, lon: fix.lon }], input.path, input.bufferM);
    if (det.onDetour) triggers.push({ trigger: "deviation", data: { offRouteM: Math.round(d.distanceM), bufferM: input.bufferM, fixes: det.fixes, since: det.since?.toISOString() } });
  }
  const ev = (fix.event ?? "").toLowerCase();
  if (ev === "crash" || ev === "accident" || ev === "hardbraking_crash") triggers.push({ trigger: "crash", data: { source: ev } });
  if (ev === "sos" || ev === "alarm" || ev === "panic") triggers.push({ trigger: "panic", data: { source: "tracker" } });
  if (ev === "powercut" || ev === "tampering" || ev === "jamming") triggers.push({ trigger: "tamper", data: { source: ev } });
  return { offRouteM: Math.round(d.distanceM), progress: d.progress, stoppedSince, triggers };
}

/** Rules that run on a timer: long stop and signal loss inside risk corridors. */
export function evaluateTick(input: {
  now: Date; status: string; lastFixAt: Date | null; lastPos: LngLat | null; stoppedSince: Date | null;
  corridors: CorridorLike[]; parks: ParkLike[]; settings: Required<TenantSettings>;
}): { trigger: Trigger; data: Record<string, unknown> }[] {
  const out: { trigger: Trigger; data: Record<string, unknown> }[] = [];
  if (input.status !== "departed" || !input.lastFixAt || !input.lastPos) return out;
  const inC = corridorsAt(input.lastPos, input.corridors, input.lastFixAt);
  const silentMin = (input.now.getTime() - input.lastFixAt.getTime()) / 60000;
  if (inC.length) {
    const threshold = Math.min(...inC.map((c) => c.signalLossMin));
    if (silentMin >= threshold) out.push({ trigger: "signal_loss", data: { corridor: inC[0].name, silentMin: Math.round(silentMin), threshold } });
  }
  if (input.stoppedSince) {
    const nearPark = input.parks.some((pk) => haversineM(input.lastPos!, [pk.lon, pk.lat]) <= pk.radiusM);
    const threshold = inC.length ? Math.min(...inC.map((c) => c.longStopMin)) : input.settings.longStopMin;
    const stoppedMin = (input.now.getTime() - input.stoppedSince.getTime()) / 60000;
    if (!nearPark && stoppedMin >= threshold) out.push({ trigger: "long_stop", data: { stoppedMin: Math.round(stoppedMin), threshold, corridor: inC[0]?.name ?? null } });
  }
  return out;
}

export type EscalationAction = { action: "escalate_central" | "page_managers" | "remind"; nextDeadline: Date; level: number } | null;
export interface Ladder { escalateToCentral: boolean; pageManagers: boolean; reminderMinutes: number }
export const DEFAULT_LADDER: Ladder = { escalateToCentral: true, pageManagers: true, reminderMinutes: 5 };

/**
 * Unacknowledged incidents climb: operator room → central room → duty managers → reminders.
 * Levels: 1 = moved to central, 2 = managers paged, 3+ = reminders. Steps switched off in settings are skipped.
 */
export function nextEscalation(i: { status: string; ackDeadline: Date; escalationLevel: number; owningRoom: string }, now: Date, ackSeconds: number, ladder: Ladder = DEFAULT_LADDER): EscalationAction {
  if (i.status !== "open" || now < i.ackDeadline) return null;
  const nextDeadline = new Date(now.getTime() + ackSeconds * 1000);
  if (i.escalationLevel === 0 && i.owningRoom === "operator" && ladder.escalateToCentral) return { action: "escalate_central", nextDeadline, level: 1 };
  if (i.escalationLevel <= 1 && ladder.pageManagers) return { action: "page_managers", nextDeadline, level: 2 };
  return { action: "remind", nextDeadline: new Date(now.getTime() + ladder.reminderMinutes * 60_000), level: Math.max(2, i.escalationLevel) + 1 };
}
