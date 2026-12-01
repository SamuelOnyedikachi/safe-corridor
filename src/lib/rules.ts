import { distanceToPath, haversineM, pointInPolygon, type LngLat } from "./geo";
import type { TenantSettings } from "@/db/schema";

export type Trigger = "panic" | "duress" | "passenger_panic" | "crash" | "deviation" | "long_stop" | "signal_loss" | "tamper";
export type Severity = "low" | "medium" | "high";

export const DEFAULTS: Required<TenantSettings> = { ackSeconds: 120, longStopMin: 20, signalLossMin: 15, deviationM: 1000, minVerification: 0 };
export const settingsOf = (s: TenantSettings | null | undefined): Required<TenantSettings> => ({ ...DEFAULTS, ...(s ?? {}) });

export const SEVERITY: Record<Trigger, Severity> = {
  panic: "high", duress: "high", passenger_panic: "high", crash: "high", tamper: "high",
  signal_loss: "high", deviation: "medium", long_stop: "medium",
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

/** Rules that run on every fresh fix. Replayed backlog (late fixes) never raises deviation. */
export function evaluateFix(input: { status: string; path: LngLat[]; bufferM: number; prevStoppedSince: Date | null; fix: Fix; late?: boolean }): FixResult {
  const { fix } = input;
  const p: LngLat = [fix.lon, fix.lat];
  const d = distanceToPath(p, input.path);
  const triggers: FixResult["triggers"] = [];
  const moving = (fix.speedKph ?? 0) >= 3;
  const stoppedSince = moving ? null : input.prevStoppedSince ?? fix.at;
  if (input.status === "departed" && !input.late && d.distanceM > input.bufferM) {
    triggers.push({ trigger: "deviation", data: { offRouteM: Math.round(d.distanceM), bufferM: input.bufferM } });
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

/** Unacknowledged incidents climb: operator room → central room → duty managers (then reminders). */
export function nextEscalation(i: { status: string; ackDeadline: Date; escalationLevel: number; owningRoom: string }, now: Date, ackSeconds: number): EscalationAction {
  if (i.status !== "open" || now < i.ackDeadline) return null;
  const nextDeadline = new Date(now.getTime() + ackSeconds * 1000);
  if (i.escalationLevel === 0 && i.owningRoom === "operator") return { action: "escalate_central", nextDeadline, level: 1 };
  if (i.escalationLevel <= 1) return { action: "page_managers", nextDeadline, level: 2 };
  return { action: "remind", nextDeadline: new Date(now.getTime() + 300_000), level: i.escalationLevel + 1 };
}
