import { createHash, randomBytes } from "crypto";
import { cookies } from "next/headers";
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { isCentral, tenantIdsWith, agencyIds } from "./permissions";
import { decrypt, hmac } from "./crypto";
import { audit } from "./audit";
import { normalizeNgPhone, maskPhone } from "./phone";
import { addDays, lagosDate, validDate } from "./schedules";
import { checksDone } from "./verification";
import { isPlaceholderNok, nokNameFor } from "@/seed/nok-names";
import type { PassengerChecks } from "@/db/schema";

export const PAX_COOKIE = "sc_pax";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export function maskNin(nin: string | null | undefined): string {
  const d = String(nin ?? "").replace(/\D/g, "");
  if (d.length < 5) return d ? "•••" : "—";
  return d.slice(0, 3) + "••••••" + d.slice(-2);
}
export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0]!;
  return parts[0] + " " + parts.slice(1).map((p) => p[0] + ".").join(" ");
}
export function maskNok(name: string, phone: string) {
  return { name: maskName(name), phone: maskPhone(phone) };
}

/** Who may open the passenger directory, and how far. */
export type DirectoryScope =
  | { kind: "all" }
  | { kind: "operator"; tenantIds: string[] }
  | { kind: "parks"; tenantIds: string[]; parkIds: string[] }
  | { kind: "agency"; incidentIds: string[] }
  /** CisTech in incident_only mode: passengers on trips with an active incident (plus self-report review). */
  | { kind: "incidents"; incidentIds: string[] }
  | { kind: "none" };

async function activeIncidentIds() {
  const rows = await db.select({ id: schema.incidents.id }).from(schema.incidents).where(inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]));
  return rows.map((r) => r.id);
}

/**
 * Who may open the passenger directory, and how far. Super admin and central follow the "CisTech manifest read" setting
 * (always = every passenger; incident_only = default, only passengers on trips with an active incident).
 */
export async function directoryScope(v: Viewer): Promise<DirectoryScope> {
  if (v.isSuperAdmin || isCentral(v)) {
    const { getSettings } = await import("./settings");
    if ((await getSettings()).cistechManifestRead === "always") return { kind: "all" };
    return { kind: "incidents", incidentIds: await activeIncidentIds() };
  }
  const operatorIds = tenantIdsWith(v, ["owner_admin", "control_operator"]);
  const clerkIds = tenantIdsWith(v, ["park_clerk", "park_manager"]);
  const clerksOnly = clerkIds.filter((id) => !operatorIds.includes(id));
  if (operatorIds.length) return { kind: "operator", tenantIds: operatorIds };
  if (clerksOnly.length) {
    const parks = await db.select({ id: schema.parks.id }).from(schema.parks)
      .where(or(inArray(schema.parks.tenantId, clerksOnly), inArray(schema.parks.authorityTenantId, clerksOnly)));
    return { kind: "parks", tenantIds: clerksOnly, parkIds: parks.map((p) => p.id) };
  }
  const ag = agencyIds(v);
  if (ag.length) {
    const grants = await db.select({ id: schema.agencyGrants.incidentId }).from(schema.agencyGrants)
      .innerJoin(schema.incidents, eq(schema.incidents.id, schema.agencyGrants.incidentId))
      .where(and(
        inArray(schema.agencyGrants.agencyTenantId, ag),
        sql`${schema.agencyGrants.expiresAt} > now()`,
        inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]),
      ));
    return { kind: "agency", incidentIds: grants.map((g) => g.id) };
  }
  return { kind: "none" };
}

export function canSeeDirectory(scope: DirectoryScope) { return scope.kind !== "none"; }

export async function canViewPassenger(v: Viewer, pax: { tripId: string }): Promise<boolean> {
  const scope = await directoryScope(v);
  if (scope.kind === "all") return true;
  const [trip] = await db.select().from(schema.trips).where(eq(schema.trips.id, pax.tripId));
  if (!trip) return false;
  if (scope.kind === "operator") return scope.tenantIds.includes(trip.tenantId);
  if (scope.kind === "parks") {
    return scope.tenantIds.includes(trip.tenantId) || (!!trip.parkId && scope.parkIds.includes(trip.parkId)) || (!!trip.destParkId && scope.parkIds.includes(trip.destParkId));
  }
  if (scope.kind === "agency" || scope.kind === "incidents") {
    if (!scope.incidentIds.length) return false;
    const inc = await db.select({ id: schema.incidents.id }).from(schema.incidents)
      .where(and(eq(schema.incidents.tripId, trip.id), inArray(schema.incidents.id, scope.incidentIds)));
    return inc.length > 0;
  }
  return false;
}

export async function canReviewTravelReport(v: Viewer, r: { tenantId: string | null; parkId: string | null }) {
  const scope = await directoryScope(v);
  if (scope.kind === "all" || scope.kind === "incidents") return true; // CisTech reviews self-reports for parks without their own clerks
  if (scope.kind === "operator" && r.tenantId && scope.tenantIds.includes(r.tenantId)) return true;
  if (scope.kind === "parks") {
    if (r.tenantId && scope.tenantIds.includes(r.tenantId)) return true;
    if (r.parkId && scope.parkIds.includes(r.parkId)) return true;
  }
  return false; // agencies do not see self-reports
}

export interface DirectoryQuery {
  q?: string; from?: string; to?: string; limit?: number; offset?: number;
  /** Drill-down filters: one operator, boarding status, payment method ("unspecified" = none recorded), fares only, NIN not verified. */
  operator?: string; status?: string; method?: string; paid?: boolean; nin?: "unverified";
}

export async function searchPassengers(v: Viewer, q: DirectoryQuery, ip?: string | null) {
  const scope = await directoryScope(v);
  if (scope.kind === "none") return { error: "Not allowed.", rows: [] as never[], total: 0 };
  const term = (q.q ?? "").trim();
  const today = lagosDate(new Date());
  const from = validDate(q.from ?? "") ? q.from! : addDays(today, -14);
  const to = validDate(q.to ?? "") ? q.to! : today;
  if (scope.kind === "all" && term.length < 2 && !q.from && !q.to) {
    // Platform admins must search or pick a period; default last 14 days is already applied, so allow it.
  }
  const start = `${from}T00:00:00+01:00`, end = `${addDays(to, 1)}T00:00:00+01:00`;
  const conds = [sql`t.scheduled_at >= ${start}::timestamptz`, sql`t.scheduled_at < ${end}::timestamptz`];
  if (scope.kind === "operator") conds.push(sql`t.tenant_id in (${sql.join(scope.tenantIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  if (scope.kind === "parks") {
    const parkList = scope.parkIds.length ? sql.join(scope.parkIds.map((id) => sql`${id}::uuid`), sql`, `) : sql`NULL`;
    const tenList = sql.join(scope.tenantIds.map((id) => sql`${id}::uuid`), sql`, `);
    conds.push(sql`(t.tenant_id in (${tenList}) or t.park_id in (${parkList}) or t.dest_park_id in (${parkList}))`);
  }
  if (scope.kind === "agency" || scope.kind === "incidents") {
    if (!scope.incidentIds.length) { await audit(v.user.id, "directory_search", "passenger", null, `q=${term || "—"} scope=${scope.kind} n=0`, ip); return { rows: [], scope, from, to, total: 0 }; }
    conds.push(sql`t.id in (select i.trip_id from incidents i where i.id in (${sql.join(scope.incidentIds.map((id) => sql`${id}::uuid`), sql`, `)}) and i.trip_id is not null)`);
  }
  // Drill-down filters narrow the list inside the viewer's scope; they never widen it.
  if (q.operator && /^[0-9a-f-]{36}$/i.test(q.operator)) conds.push(sql`t.tenant_id = ${q.operator}::uuid`);
  if (q.status && ["booked", "boarded", "no_show", "cancelled"].includes(q.status)) conds.push(sql`p.boarding_status::text = ${q.status}`);
  else if (q.paid || q.method) conds.push(sql`p.boarding_status in ('booked','boarded')`);
  if (q.method) conds.push(q.method === "unspecified" ? sql`p.payment_method is null` : sql`p.payment_method = ${q.method}`);
  if (q.paid) conds.push(sql`p.fare_paid_kobo is not null`);
  if (q.nin === "unverified") conds.push(sql`p.nin_verified = false and p.boarding_status <> 'no_show'`);
  // NIN search: exact 11 digits, matched by HMAC (no decryption needed).
  const ninTerm = /^\d{11}$/.test(term) ? hmac(term, "nin") : null;
  if (ninTerm) conds.push(sql`p.nin_hash = ${ninTerm}`);
  const rows = await db.execute<Record<string, unknown>>(sql`
    select p.id, p.seat_no, p.name_enc, p.phone_enc, p.phone_hash, p.nin_verified, p.nin_enc, p.checks, p.verification_level, p.boarding_status, p.fare_paid_kobo, p.payment_method,
           t.id as trip_id, t.code, t.scheduled_at, t.park_id, t.dest_park_id, t.tenant_id,
           r.origin, r.destination, te.name as operator, v.plate
    from passengers p
    join trips t on t.id = p.trip_id
    join routes r on r.id = t.route_id
    join tenants te on te.id = t.tenant_id
    join vehicles v on v.id = t.vehicle_id
    where ${sql.join(conds, sql` and `)}
    order by t.scheduled_at desc
    limit 5000`);
  // Filter by search term after decrypting — names are encrypted, so we cannot WHERE on them.
  // Phone search uses the hash. Name search is post-filter on this page of results (period-scoped).
  const phoneHash = term && normalizeNgPhone(term) ? hmac(normalizeNgPhone(term)!, "phone") : null;
  const filtered = rows.filter((r) => {
    if (!term || ninTerm) return true;
    if (phoneHash && r.phone_hash === phoneHash) return true;
    if (String(r.code).toLowerCase().includes(term.toLowerCase())) return true;
    if (String(r.plate).toLowerCase().includes(term.toLowerCase())) return true;
    try {
      const name = decrypt(String(r.name_enc));
      return name.toLowerCase().includes(term.toLowerCase());
    } catch { return false; }
  });
  const total = filtered.length;
  const pageRows = filtered.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50));
  await audit(v.user.id, "directory_search", "passenger", null, `q=${ninTerm ? "nin:•••" : term || "—"} ${from}..${to} scope=${scope.kind} n=${filtered.length}`, ip);
  return {
    scope, from, to, total,
    rows: pageRows.map((r) => {
      let name = "—", phone: string | null = null;
      try { name = decrypt(String(r.name_enc)); } catch { /* */ }
      try { phone = r.phone_enc ? decrypt(String(r.phone_enc)) : null; } catch { /* */ }
      return {
        id: String(r.id), tripId: String(r.trip_id), code: String(r.code), operator: String(r.operator),
        origin: String(r.origin), destination: String(r.destination), plate: String(r.plate),
        seat: Number(r.seat_no), name: maskName(name), phone: phone ? maskPhone(phone) : "—",
        ninVerified: !!r.nin_verified, boarding: String(r.boarding_status),
        nin: r.nin_enc ? (() => { try { return maskNin(decrypt(String(r.nin_enc))); } catch { return "•••"; } })() : null,
        checks: checksDone((r.checks ?? {}) as PassengerChecks, !!r.nin_enc), level: Number(r.verification_level ?? 0),
        fareKobo: r.fare_paid_kobo == null ? null : Number(r.fare_paid_kobo),
        paymentMethod: r.payment_method ? String(r.payment_method) : null,
        scheduledAt: String(r.scheduled_at),
      };
    }),
  };
}

export async function passengerProfile(v: Viewer, id: string, ip?: string | null) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, id));
  if (!p) return { error: "Not found." as const };
  if (!(await canViewPassenger(v, p))) return { error: "Not allowed." as const };
  const [trip] = await db.select({ t: schema.trips, r: schema.routes, te: schema.tenants, plate: schema.vehicles.plate })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(eq(schema.trips.id, p.tripId));
  const scope = await directoryScope(v);
  await audit(v.user.id, "directory_view", "passenger", id, `${trip ? trip.t.code : "—"} scope=${scope.kind}`, ip);
  const name = decrypt(p.nameEnc), phone = decrypt(p.phoneEnc), nokPhone = decrypt(p.nokPhoneEnc);
  let nokName = decrypt(p.nokNameEnc);
  if (isPlaceholderNok(nokName)) nokName = nokNameFor(name || p.id);
  const nin = p.ninEnc ? decrypt(p.ninEnc) : "";
  return {
    p: {
      id: p.id, seat: p.seatNo, name, phone: phone || null, phoneMasked: phone ? maskPhone(phone) : "—",
      nokName, nokPhone, nokNameMasked: maskName(nokName), nokPhoneMasked: maskPhone(nokPhone),
      nokRelationship: p.nokRelationship, ninVerified: p.ninVerified, level: p.verificationLevel,
      boarding: p.boardingStatus, fareKobo: p.farePaidKobo, paymentMethod: p.paymentMethod, paymentRef: p.paymentRef,
      ageBand: p.ageBand, source: p.source,
      ninMasked: nin ? maskNin(nin) : null, checks: checksDone(p.checks ?? {}, !!nin), photoIdType: p.photoIdType,
      disembarkedAt: p.disembarkedAt, boardedAt: p.boardedAt,
    },
    trip: trip ? { id: trip.t.id, code: trip.t.code, operator: trip.te.name, origin: trip.r.origin, destination: trip.r.destination, plate: trip.plate, scheduledAt: trip.t.scheduledAt, status: trip.t.status } : null,
  };
}

/* ---------------- Passenger self-service sessions ---------------- */

export async function createPassengerSession(phone: string) {
  const { encrypt } = await import("./crypto");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 12 * 3_600_000);
  await db.insert(schema.passengerSessions).values({ id: sha(token), phoneHash: hmac(phone, "phone"), phoneEnc: encrypt(phone), expiresAt });
  const jar = await cookies();
  jar.set(PAX_COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", expires: expiresAt,
    secure: (process.env.APP_URL ?? "").startsWith("https://") && process.env.NODE_ENV === "production",
  });
}

export async function destroyPassengerSession() {
  const jar = await cookies();
  const t = jar.get(PAX_COOKIE)?.value;
  if (t) await db.delete(schema.passengerSessions).where(eq(schema.passengerSessions.id, sha(t)));
  jar.delete(PAX_COOKIE);
}

export async function getPassengerSession(): Promise<{ phoneHash: string; phone: string } | null> {
  const t = (await cookies()).get(PAX_COOKIE)?.value;
  if (!t) return null;
  const [row] = await db.select().from(schema.passengerSessions)
    .where(and(eq(schema.passengerSessions.id, sha(t)), sql`${schema.passengerSessions.expiresAt} > now()`));
  if (!row) return null;
  return { phoneHash: row.phoneHash, phone: decrypt(row.phoneEnc) };
}
export async function getPassengerPhoneHash(): Promise<string | null> {
  return (await getPassengerSession())?.phoneHash ?? null;
}

export async function addTravelReport(phone: string, input: {
  name: string; parkId?: string | null; tenantId?: string | null; plate?: string | null;
  travelDate: string; seat?: string | null; nin?: string | null; nokName?: string | null; nokPhone?: string | null; notes?: string | null;
  /** Trip suggested by ticket snap. Only a hint for the reviewing clerk; the report stays self-reported until they confirm. */
  tripId?: string | null; aiAssisted?: boolean;
}) {
  const { encrypt } = await import("./crypto");
  if (!validDate(input.travelDate)) return { error: "Pick a valid travel date." };
  if (input.travelDate > lagosDate(new Date())) return { error: "The travel date cannot be in the future." };
  const name = input.name.trim();
  if (name.length < 2) return { error: "Give the passenger's name." };
  const nokPhone = input.nokPhone ? normalizeNgPhone(input.nokPhone) : null;
  if (input.nokPhone && !nokPhone) return { error: "Next-of-kin phone is not a valid Nigerian number." };
  const nin = (input.nin ?? "").replace(/\D/g, "");
  if (input.nin && nin.length !== 11) return { error: "NIN must be 11 digits, or leave it blank." };
  let tripId: string | null = null;
  if (input.tripId && /^[0-9a-f-]{36}$/i.test(input.tripId)) tripId = (await db.select({ id: schema.trips.id }).from(schema.trips).where(eq(schema.trips.id, input.tripId)))[0]?.id ?? null;
  const [row] = await db.insert(schema.travelReports).values({
    phoneHash: hmac(phone, "phone"),
    nameEnc: encrypt(name), phoneEnc: encrypt(phone),
    ninEnc: nin ? encrypt(nin) : null,
    ninHash: nin ? hmac(nin, "nin") : null,
    nokNameEnc: input.nokName?.trim() ? encrypt(input.nokName.trim()) : null,
    nokPhoneEnc: nokPhone ? encrypt(nokPhone) : null,
    parkId: input.parkId || null, tenantId: input.tenantId || null,
    plate: input.plate?.trim().toUpperCase().slice(0, 12) || null,
    travelDate: input.travelDate, seat: input.seat?.trim().slice(0, 8) || null,
    notes: input.notes?.trim().slice(0, 400) || null, status: "self_reported",
    tripId, aiAssisted: !!input.aiAssisted,
  }).returning({ id: schema.travelReports.id });
  return { ok: "Recorded. A clerk will confirm it.", id: row.id };
}

export async function myTravelReports(phoneHash: string) {
  return db.select().from(schema.travelReports).where(eq(schema.travelReports.phoneHash, phoneHash)).orderBy(desc(schema.travelReports.createdAt)).limit(50);
}

export async function setTravelReportStatus(v: Viewer, id: string, status: "confirmed" | "rejected", reason?: string | null, ip?: string | null) {
  const [r] = await db.select().from(schema.travelReports).where(eq(schema.travelReports.id, id));
  if (!r) return { error: "Not found." };
  if (!(await canReviewTravelReport(v, r))) return { error: "Not allowed." };
  if (r.status !== "self_reported") return { error: "This report has already been reviewed." };
  await db.update(schema.travelReports).set({
    status, confirmedBy: v.user.id, confirmedAt: new Date(), rejectReason: status === "rejected" ? (reason ?? "").slice(0, 200) || "Rejected" : null,
  }).where(eq(schema.travelReports.id, id));
  await audit(v.user.id, status === "confirmed" ? "travel_confirm" : "travel_reject", "travel_report", id, reason ?? null, ip);
  return { ok: status === "confirmed" ? "Confirmed." : "Rejected." };
}

export async function listPendingReports(v: Viewer) {
  const scope = await directoryScope(v);
  if (scope.kind === "none" || scope.kind === "agency") return [];
  const conds = [eq(schema.travelReports.status, "self_reported")];
  if (scope.kind === "operator") conds.push(inArray(schema.travelReports.tenantId, scope.tenantIds));
  if (scope.kind === "parks") conds.push(or(inArray(schema.travelReports.tenantId, scope.tenantIds), scope.parkIds.length ? inArray(schema.travelReports.parkId, scope.parkIds) : sql`false`)!);
  return db.select().from(schema.travelReports).where(and(...conds)).orderBy(desc(schema.travelReports.createdAt)).limit(100);
}
