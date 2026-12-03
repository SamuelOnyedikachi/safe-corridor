import { sql } from "drizzle-orm";
import { db } from "@/db";
import { lagosDate } from "./schedules";
import type { TenantSettings } from "@/db/schema";
import { settingsOf } from "./rules";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const isYmd = (s: string | null | undefined): s is string => !!s && YMD.test(s);

/** A missing date is unknown, not expired. */
export function isExpired(ymd: string | null | undefined, today: string): boolean {
  return isYmd(ymd) && ymd < today;
}

export type VehicleDocs = { plate: string; insuranceExpires?: string | null; roadworthinessExpires?: string | null; fleetStatus?: string | null; active?: boolean };
export type DriverDocs = { name?: string; licenseExpires?: string | null; ninVerified?: boolean; licenseNo?: string | null };

export function vehicleFlags(v: VehicleDocs, today: string): string[] {
  const out: string[] = [];
  if (isExpired(v.insuranceExpires, today)) out.push("expired insurance");
  if (isExpired(v.roadworthinessExpires, today)) out.push("expired roadworthiness");
  if (v.fleetStatus === "maintenance") out.push("in maintenance");
  if (v.fleetStatus === "decommissioned" || v.active === false) out.push("decommissioned");
  return out;
}

export function driverFlags(d: DriverDocs, today: string): string[] {
  const out: string[] = [];
  if (isExpired(d.licenseExpires, today)) out.push("expired licence");
  if (!d.ninVerified) out.push("unverified NIN");
  return out;
}

/** Why a trip must not leave, or null if it may. Honour the operator's blockExpiredDocs setting. */
export function departureBlock(
  settings: TenantSettings | null | undefined,
  vehicle: VehicleDocs | null,
  driver: DriverDocs | null,
  today = lagosDate(new Date()),
): string | null {
  if (!vehicle) return "Vehicle not found.";
  if (vehicle.active === false || vehicle.fleetStatus === "decommissioned") return `${vehicle.plate} has been decommissioned.`;
  if (vehicle.fleetStatus === "maintenance") return `${vehicle.plate} is in maintenance.`;
  if (!settingsOf(settings).blockExpiredDocs) return null;
  const vf = vehicleFlags(vehicle, today).filter((f) => f.startsWith("expired"));
  if (vf.length) return `${vehicle.plate}: ${vf.join(", ")}. Departure is blocked by this operator's compliance rule.`;
  if (driver) {
    const df = driverFlags(driver, today).filter((f) => f.startsWith("expired"));
    if (df.length) return `Driver${driver.name ? ` ${driver.name}` : ""}: ${df.join(", ")}. Departure is blocked by this operator's compliance rule.`;
  }
  return null;
}

export interface ComplianceFlag { kind: string; subject: string; operator: string; detail: string }
export interface ComplianceReport {
  score: number;
  vehicles: number; drivers: number;
  expiredInsurance: number; expiredRoadworthiness: number;
  expiredLicenses: number; unverifiedDriverNin: number; unverifiedPassengerNin: number;
  flags: ComplianceFlag[];
}

export async function complianceReport(scope: string[] | null, today = lagosDate(new Date())): Promise<ComplianceReport> {
  const scopeSql = scope === null ? sql`true` : scope.length
    ? sql`te.id in (${sql.join(scope.map((s) => sql`${s}::uuid`), sql`, `)})`
    : sql`false`;
  const veh = await db.execute<Record<string, unknown>>(sql`
    select v.plate, te.name as operator, v.insurance_expires, v.roadworthiness_expires, v.fleet_status
    from vehicles v join tenants te on te.id = v.tenant_id
    where v.active = true and ${scopeSql}`);
  const drv = await db.execute<Record<string, unknown>>(sql`
    select u.display_name as name, te.name as operator, d.license_expires, d.nin_verified, d.license_no
    from drivers d join users u on u.id = d.user_id join tenants te on te.id = d.tenant_id
    where u.status = 'active' and ${scopeSql}`);
  const [pax] = await db.execute<Record<string, unknown>>(sql`
    select count(*) filter (where p.nin_verified = false and p.boarding_status <> 'no_show')::int as unverified,
           count(*) filter (where p.boarding_status <> 'no_show')::int as total
    from passengers p join trips t on t.id = p.trip_id join tenants te on te.id = t.tenant_id
    where t.scheduled_at > now() - interval '90 days' and ${scopeSql}`);
  const flags: ComplianceFlag[] = [];
  let expiredInsurance = 0, expiredRoadworthiness = 0, expiredLicenses = 0, unverifiedDriverNin = 0;
  for (const v of veh) {
    if (isExpired(v.insurance_expires as string, today)) { expiredInsurance++; flags.push({ kind: "insurance", subject: String(v.plate), operator: String(v.operator), detail: `Insurance expired ${v.insurance_expires}` }); }
    if (isExpired(v.roadworthiness_expires as string, today)) { expiredRoadworthiness++; flags.push({ kind: "roadworthiness", subject: String(v.plate), operator: String(v.operator), detail: `Roadworthiness expired ${v.roadworthiness_expires}` }); }
  }
  for (const d of drv) {
    if (isExpired(d.license_expires as string, today)) { expiredLicenses++; flags.push({ kind: "licence", subject: String(d.name), operator: String(d.operator), detail: `Licence expired ${d.license_expires}` }); }
    if (!d.nin_verified) { unverifiedDriverNin++; flags.push({ kind: "driver_nin", subject: String(d.name), operator: String(d.operator), detail: "Driver NIN not verified" }); }
  }
  const unverifiedPassengerNin = Number(pax?.unverified ?? 0);
  const paxTotal = Number(pax?.total ?? 0);
  const items = veh.length * 2 + drv.length * 2 + (paxTotal ? 1 : 0);
  const flagged = expiredInsurance + expiredRoadworthiness + expiredLicenses + unverifiedDriverNin + (paxTotal ? (unverifiedPassengerNin > 0 ? 1 : 0) : 0);
  // Score is the share of check-groups that are clean (per vehicle: insurance & roadworthiness; per driver: licence & NIN; plus a passenger-NIN group).
  const score = items ? Math.round(100 * (1 - flagged / items)) : 100;
  return {
    score, vehicles: veh.length, drivers: drv.length,
    expiredInsurance, expiredRoadworthiness, expiredLicenses, unverifiedDriverNin, unverifiedPassengerNin,
    flags: flags.slice(0, 200),
  };
}
