import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, ticketToken } from "./crypto";
import { levelInfo, checksDone } from "./verification";
import { starName, starPhone, starNin } from "./manifestPii";
import { getVerificationSettings, effectiveMinLevel } from "./settings";
import type { PaxRow, StepModes } from "@/app/park/trips/[id]/Boarding";
import { manifestRowView } from "@/lib/manifestRows";

/** Everything the boarding screen needs for one trip (shared by /park/trips/[id] and the boarding-agent app). */
export async function boardingView(id: string) {
  const [row] = await db.select({ t: schema.trips, r: schema.routes, veh: schema.vehicles, tenant: schema.tenants, driver: schema.users.displayName }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId)).where(eq(schema.trips.id, id));
  if (!row) return null;
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, id)).orderBy(asc(schema.passengers.seatNo));
  const rows: PaxRow[] = pax.map((p) => {
    const lv = levelInfo(p.verificationLevel); const ph = decrypt(p.phoneEnc);
    return { id: p.id, seatNo: p.seatNo, name: starName(decrypt(p.nameEnc)), phone: ph ? starPhone(ph) : null, nokName: starName(decrypt(p.nokNameEnc)), nokPhone: starPhone(decrypt(p.nokPhoneEnc)), level: p.verificationLevel, levelCode: lv.code, levelLabel: lv.label, boarding: p.boardingStatus, ageBand: p.ageBand, ticketUrl: `/ticket/${p.id}?t=${ticketToken(p.id)}`, ninMasked: p.ninEnc ? starNin(decrypt(p.ninEnc)) : null, checks: checksDone(p.checks ?? {}, !!p.ninEnc), hasPhotoId: !!p.checks?.photoId, ninStatus: p.checks?.nin?.status ?? null };
  });
  const open = ["scheduled", "boarding"].includes(row.t.status) && !row.t.manifestClosedAt;
  const vs = await getVerificationSettings();
  const minL = effectiveMinLevel(vs.minLevel, row.tenant.settings?.minVerification);
  const modes: StepModes = { nokCall: vs.nokCall, phoneOtp: vs.phoneOtp, nin: vs.nin, ninCapture: vs.ninCapture, photoId: vs.photoId, phonePresent: vs.phonePresent, minLevel: vs.minLevel };
  const required = (Object.entries(modes) as [string, string | number][]).filter(([k, m]) => k !== "minLevel" && m === "required").map(([k]) => k);
  return { ...row, pax, rows, views: pax.map(manifestRowView), open, minL, modes, required, taken: pax.map((p) => p.seatNo) };
}
