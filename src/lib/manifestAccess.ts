import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { audit } from "./audit";
import { agencyIds, canApproveManifestRequest, canViewManifest, isCentral, type ManifestCtx } from "./permissions";
import { notify, notifyMany } from "./notifications";
import { decrypt } from "./crypto";
import { isPiiField, starText, type ManifestPiiField } from "./manifestPii";
import { getSettings } from "./settings";

export async function isFrscViewer(v: Viewer): Promise<boolean> {
  const ids = agencyIds(v);
  if (!ids.length) return false;
  const rows = await db.select({ kind: schema.tenants.agencyKind }).from(schema.tenants).where(inArray(schema.tenants.id, ids));
  return rows.some((r) => r.kind === "frsc");
}

/** A government convoy trip (or any trip of a government group). FRSC's standing manifest access excludes these. */
export async function isGovTrip(tripId: string): Promise<boolean> {
  const [r] = await db.select({ convoyId: schema.trips.convoyId, groupKind: schema.tenants.groupKind }).from(schema.trips)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.trips.id, tripId));
  return !!r && (!!r.convoyId || r.groupKind === "government");
}

export async function destParkTenantIds(destParkId: string | null | undefined): Promise<string[]> {
  if (!destParkId) return [];
  return (await db.select({ a: schema.parks.authorityTenantId }).from(schema.parks).where(eq(schema.parks.id, destParkId)))
    .map((x) => x.a).filter((x): x is string => !!x);
}

export async function manifestContext(v: Viewer, trip: { id: string; tenantId: string; destParkId?: string | null; driverUserId?: string | null; status: string; manifestClosedAt?: Date | null }): Promise<{ ok: boolean; ctx: ManifestCtx; destParkTenantIds: string[] }> {
  const dest = await destParkTenantIds(trip.destParkId);
  const active = await db.select({ id: schema.incidents.id }).from(schema.incidents)
    .where(and(eq(schema.incidents.tripId, trip.id), inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"])));
  const ag = agencyIds(v);
  const granted = ag.length ? await db.select({ id: schema.agencyGrants.incidentId }).from(schema.agencyGrants)
    .innerJoin(schema.incidents, eq(schema.incidents.id, schema.agencyGrants.incidentId))
    .where(and(eq(schema.incidents.tripId, trip.id), inArray(schema.agencyGrants.agencyTenantId, ag), gt(schema.agencyGrants.expiresAt, new Date()))) : [];
  const [req] = await db.select({ id: schema.manifestRequests.id }).from(schema.manifestRequests)
    .where(and(eq(schema.manifestRequests.tripId, trip.id), eq(schema.manifestRequests.requesterUserId, v.user.id), eq(schema.manifestRequests.status, "approved")));
  const { cistechManifestRead } = await getSettings();
  const govConvoy = await isGovTrip(trip.id);
  const ctx: ManifestCtx = {
    govConvoy,
    activeIncident: active.length > 0,
    agencyGranted: granted.length > 0,
    cistechRead: cistechManifestRead,
    isFrsc: await isFrscViewer(v),
    departed: trip.status === "departed" || trip.status === "arrived" || !!trip.manifestClosedAt,
    requestApproved: !!req,
  };
  const ok = canViewManifest(v, { tenantId: trip.tenantId, destParkTenantIds: dest, driverUserId: trip.driverUserId }, ctx);
  return { ok, ctx, destParkTenantIds: dest };
}

/** Auto-send the sealed manifest to the driver, the operator, and FRSC officers at departure. */
export async function dispatchManifest(tripId: string) {
  const [row] = await db.select({ t: schema.trips, code: schema.trips.code, tenant: schema.tenants.name }).from(schema.trips)
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.trips.id, tripId));
  if (!row) return { sent: 0 };
  const href = `/trips/${tripId}/manifest`;
  const title = `Manifest ${row.t.code}`;
  const body = `The passenger manifest for ${row.t.code} (${row.tenant}) is ready. Personal details stay hidden until you reveal a field.`;
  const targets: { audience: string; userId: string; tenantId: string }[] = [];
  if (row.t.driverUserId) targets.push({ audience: "driver", userId: row.t.driverUserId, tenantId: row.t.tenantId });
  const ops = await db.select({ userId: schema.memberships.userId }).from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, row.t.tenantId), inArray(schema.memberships.role, ["owner_admin", "control_operator", "park_clerk"])));
  for (const o of ops) targets.push({ audience: "operator", userId: o.userId, tenantId: row.t.tenantId });
  const frsc = await db.select({ userId: schema.memberships.userId, tenantId: schema.memberships.tenantId })
    .from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.tenants.type, "agency"), eq(schema.tenants.agencyKind, "frsc"), eq(schema.memberships.role, "agency_officer"), eq(schema.users.status, "active")));
  if (!(await isGovTrip(tripId))) for (const f of frsc) targets.push({ audience: "frsc", userId: f.userId, tenantId: f.tenantId });
  const uniq = new Map<string, { audience: string; userId: string; tenantId: string }>();
  for (const t of targets) if (!uniq.has(t.userId)) uniq.set(t.userId, t);
  const rows = [...uniq.values()];
  if (rows.length) {
    await db.insert(schema.manifestDispatches).values(rows.map((t) => ({ tripId, audience: t.audience, recipientUserId: t.userId, recipientTenantId: t.tenantId })));
    await notifyMany(rows.map((t) => t.userId), title, body, { href, kind: "manifest" });
  }
  await audit(null, "manifest_dispatch", "trip", tripId, `${rows.length} recipients`, null);
  return { sent: rows.length };
}

export async function requestManifest(v: Viewer, tripId: string, reason: string, ip?: string | null) {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  const text = reason.trim().slice(0, 300);
  if (text.length < 4) return { error: "Say why you need the manifest." };
  const tenantId = agencyIds(v)[0] ?? v.memberships[0]?.tenantId ?? null;
  const [row] = await db.insert(schema.manifestRequests).values({
    tripId, requesterUserId: v.user.id, requesterTenantId: tenantId, reason: text, status: "pending",
  }).returning({ id: schema.manifestRequests.id });
  await audit(v.user.id, "manifest_request", "trip", tripId, text, ip ?? null);
  const ops = await db.select({ userId: schema.memberships.userId }).from(schema.memberships)
    .where(and(eq(schema.memberships.tenantId, t.tenantId), eq(schema.memberships.role, "owner_admin")));
  await notifyMany(ops.map((o) => o.userId), `Manifest request for ${t.code}`, `${v.user.displayName} asked to open the manifest: ${text}`, { href: `/trips/${tripId}/manifest`, kind: "manifest_request" });
  return { ok: "Request sent. You will be notified when it is reviewed.", id: row.id };
}

export async function decideManifestRequest(v: Viewer, requestId: string, approve: boolean, ip?: string | null) {
  const [req] = await db.select({ r: schema.manifestRequests, t: schema.trips }).from(schema.manifestRequests)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.manifestRequests.tripId)).where(eq(schema.manifestRequests.id, requestId));
  if (!req) return { error: "Request not found." };
  if (!canApproveManifestRequest(v, req.t.tenantId)) return { error: "You cannot review this request." };
  if (req.r.status !== "pending") return { error: "This request has already been reviewed." };
  const status = approve ? "approved" : "denied";
  await db.update(schema.manifestRequests).set({ status, decidedBy: v.user.id, decidedAt: new Date() }).where(eq(schema.manifestRequests.id, requestId));
  await audit(v.user.id, approve ? "manifest_request_approved" : "manifest_request_denied", "trip", req.t.id, requestId, ip ?? null);
  await notify(req.r.requesterUserId, `Manifest ${req.t.code} ${status}`, approve ? "You can now open this manifest. Personal details stay hidden until you reveal a field." : "Your request to open this manifest was declined.", { href: `/trips/${req.t.id}/manifest`, kind: "manifest_request" });
  return { ok: approve ? "Request approved." : "Request declined." };
}

export async function listPendingRequests(v: Viewer) {
  const tenantIds = v.isSuperAdmin || isCentral(v) ? null : v.memberships.filter((m) => m.role === "owner_admin").map((m) => m.tenantId);
  if (tenantIds && !tenantIds.length) return [];
  const pending = eq(schema.manifestRequests.status, "pending");
  const where = tenantIds ? and(pending, inArray(schema.trips.tenantId, tenantIds)) : pending;
  return db.select({ r: schema.manifestRequests, t: schema.trips, who: schema.users.displayName })
    .from(schema.manifestRequests).innerJoin(schema.trips, eq(schema.trips.id, schema.manifestRequests.tripId))
    .innerJoin(schema.users, eq(schema.users.id, schema.manifestRequests.requesterUserId))
    .where(where).orderBy(desc(schema.manifestRequests.createdAt)).limit(50);
}

export type MaskedPassenger = {
  id: string; seatNo: number; boarding: string; ageBand: string | null; guardianSeat: number | null;
  name: string; phone: string; nin: string; nokName: string; nokPhone: string; nokRelationship: string | null;
  level: number; farePaidKobo: number | null; paymentMethod: string | null; source: string;
};

export function maskPassengerRow(p: typeof schema.passengers.$inferSelect): MaskedPassenger {
  const name = decrypt(p.nameEnc);
  const phone = decrypt(p.phoneEnc) || "";
  const nin = p.ninEnc ? decrypt(p.ninEnc) : "";
  const nokName = decrypt(p.nokNameEnc);
  const nokPhone = decrypt(p.nokPhoneEnc);
  return {
    id: p.id, seatNo: p.seatNo, boarding: p.boardingStatus, ageBand: p.ageBand, guardianSeat: p.guardianSeat,
    name: starText(name, "name"), phone: phone ? starText(phone, "phone") : "—", nin: nin ? starText(nin, "nin") : "—",
    nokName: starText(nokName, "nokName"), nokPhone: nokPhone ? starText(nokPhone, "nokPhone") : "—",
    nokRelationship: p.nokRelationship, level: p.verificationLevel, farePaidKobo: p.farePaidKobo, paymentMethod: p.paymentMethod, source: p.source,
  };
}

export async function revealPassengerField(v: Viewer, tripId: string, passengerId: string, field: string, ip?: string | null): Promise<{ ok: true; value: string } | { error: string }> {
  if (!isPiiField(field)) return { error: "Unknown field." };
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  const acc = await manifestContext(v, t);
  if (!acc.ok) {
    await audit(v.user.id, "manifest_reveal_denied", "passenger", passengerId, field, ip ?? null);
    return { error: "You cannot open this manifest." };
  }
  const [p] = await db.select().from(schema.passengers).where(and(eq(schema.passengers.id, passengerId), eq(schema.passengers.tripId, tripId)));
  if (!p) return { error: "Passenger not found." };
  const raw: Record<ManifestPiiField, string> = {
    name: decrypt(p.nameEnc),
    phone: decrypt(p.phoneEnc) || "",
    nin: p.ninEnc ? decrypt(p.ninEnc) : "",
    nokName: decrypt(p.nokNameEnc),
    nokPhone: decrypt(p.nokPhoneEnc),
  };
  const value = raw[field];
  await audit(v.user.id, "manifest_reveal", "passenger", passengerId, `${field} trip=${tripId}`, ip ?? null);
  return { ok: true, value: value || "—" };
}


export type RevealedRow = Record<ManifestPiiField, string>;

/**
 * Reveals every personal field of up to 50 passengers on one trip (the manifest's per-row eye and "Show all").
 * Same access check as a single field; each passenger revealed is written to the audit log with the fields shown.
 */
export async function revealPassengerRows(v: Viewer, tripId: string, passengerIds: string[], ip?: string | null): Promise<{ ok: true; rows: Record<string, RevealedRow> } | { error: string }> {
  const ids = [...new Set(passengerIds.filter((x) => typeof x === "string" && /^[\w-]{1,64}$/.test(x)))].slice(0, 50);
  if (!ids.length) return { error: "No passengers." };
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  const acc = await manifestContext(v, t);
  if (!acc.ok) {
    for (const id of ids) await audit(v.user.id, "manifest_reveal_denied", "passenger", id, "row", ip ?? null);
    return { error: "You cannot open this manifest." };
  }
  const pax = await db.select().from(schema.passengers).where(and(eq(schema.passengers.tripId, tripId), inArray(schema.passengers.id, ids)));
  const rows: Record<string, RevealedRow> = {};
  for (const p of pax) {
    const r: RevealedRow = { name: decrypt(p.nameEnc) || "—", phone: decrypt(p.phoneEnc) || "—", nin: (p.ninEnc ? decrypt(p.ninEnc) : "") || "—", nokName: decrypt(p.nokNameEnc) || "—", nokPhone: decrypt(p.nokPhoneEnc) || "—" };
    rows[p.id] = r;
    const fields = (Object.keys(r) as ManifestPiiField[]).filter((f) => r[f] !== "—");
    await audit(v.user.id, "manifest_reveal", "passenger", p.id, `${fields.join(",")} trip=${tripId} row`, ip ?? null);
  }
  return { ok: true, rows };
}

/** Departed-trip manifests this agency may open, or may request. */
export async function agencyManifestList(v: Viewer, limit = 40) {
  const frsc = await isFrscViewer(v);
  const rows = await db.select({
    id: schema.trips.id, code: schema.trips.code, status: schema.trips.status, departedAt: schema.trips.departedAt,
    origin: schema.routes.origin, destination: schema.routes.destination, plate: schema.vehicles.plate, operator: schema.tenants.name,
  }).from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(inArray(schema.trips.status, ["departed", "arrived"]))
    .orderBy(desc(schema.trips.departedAt)).limit(frsc ? limit : 80);
  const mine = await db.select({ tripId: schema.manifestRequests.tripId, status: schema.manifestRequests.status })
    .from(schema.manifestRequests).where(eq(schema.manifestRequests.requesterUserId, v.user.id));
  const req = new Map(mine.map((r) => [r.tripId, r.status]));
  const out: { id: string; code: string; status: string; departedAt: Date | null; origin: string; destination: string; plate: string; operator: string; access: "auto" | "approved" | "pending" | "request" }[] = [];
  for (const r of rows) {
    const st = req.get(r.id);
    const access = frsc ? "auto" as const : st === "approved" ? "approved" as const : st === "pending" ? "pending" as const : "request" as const;
    if (!frsc && access === "request" && out.length >= limit && !st) continue;
    out.push({ ...r, access });
    if (out.length >= limit) break;
  }
  return { frsc, rows: out };
}

export { type ManifestPiiField };


export type FeedFilters = { q?: string; kind?: string; status?: string; corridor?: string };
export type FeedRow = { id: string; code: string; kind: "public" | "private" | "convoy"; status: string; at: Date | null; origin: string; destination: string; plate: string; operator: string; pax: number; frsc: string | null; frscName: string | null };
const FEED_STATUSES: Record<string, string[]> = { live: ["scheduled", "boarding", "departed"], scheduled: ["scheduled"], boarding: ["boarding"], departed: ["departed"], arrived: ["arrived"], all: ["scheduled", "boarding", "departed", "arrived"] };

/**
 * The standing manifest feed: every public (operator/park) and private trip, with or without an incident.
 * FRSC officers: government convoys and government groups excluded. Super admin: everything, convoys included.
 * Rows carry no personal data; the manifest page masks by default and audits every reveal. Null for anyone else.
 */
export async function manifestFeed(v: Viewer, f: FeedFilters = {}, limit = 200): Promise<{ who: "super" | "frsc"; rows: FeedRow[] } | null> {
  const who = v.isSuperAdmin ? "super" as const : (await isFrscViewer(v)) && v.memberships.some((m) => m.role === "agency_officer") ? "frsc" as const : null;
  if (!who) return null;
  const { sql: dsql, or, ilike, isNull, ne } = await import("drizzle-orm");
  const { routeCorridor, frscCorridor } = await import("./frsc/corridors");
  const statuses = FEED_STATUSES[f.status ?? "live"] ?? FEED_STATUSES.live;
  const where = [inArray(schema.trips.status, statuses as never)];
  if (who === "frsc") { where.push(isNull(schema.trips.convoyId)); where.push(ne(schema.tenants.groupKind, "government")); }
  if (f.kind === "private") where.push(eq(schema.trips.kind, "private"));
  if (f.kind === "public") { where.push(ne(schema.trips.kind, "private")); where.push(isNull(schema.trips.convoyId)); }
  if (f.kind === "convoy" && who === "super") where.push(dsql`${schema.trips.convoyId} is not null`);
  const q = (f.q ?? "").trim().slice(0, 40).replace(/[%_\\]/g, "");
  if (q) where.push(or(ilike(schema.trips.code, `%${q}%`), ilike(schema.vehicles.plate, `%${q}%`), ilike(schema.routes.origin, `%${q}%`), ilike(schema.routes.destination, `%${q}%`), ilike(schema.tenants.name, `%${q}%`))!);
  const rows = await db.select({
    id: schema.trips.id, code: schema.trips.code, kind: schema.trips.kind, convoyId: schema.trips.convoyId, status: schema.trips.status,
    at: dsql<Date | null>`coalesce(${schema.trips.departedAt}, ${schema.trips.scheduledAt})`, origin: schema.routes.origin, destination: schema.routes.destination,
    path: schema.routes.path, plate: schema.vehicles.plate, operator: schema.tenants.name,
    pax: dsql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id})`,
  }).from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(and(...where)).orderBy(desc(dsql`coalesce(${schema.trips.departedAt}, ${schema.trips.scheduledAt})`)).limit(limit);
  const out: FeedRow[] = [];
  for (const r of rows) {
    const c = r.convoyId ? null : routeCorridor(r.path as [number, number][]);
    if (f.corridor && (f.corridor === "any" ? !c : c?.key !== f.corridor)) continue;
    const at = r.at ? new Date(r.at) : null;
    out.push({ id: r.id, code: r.code, kind: r.convoyId ? "convoy" : r.kind === "private" ? "private" : "public", status: r.status, at, origin: r.origin, destination: r.destination, plate: r.kind === "private" ? r.plate : r.plate, operator: r.kind === "private" ? "Private trip" : r.operator, pax: Number(r.pax) || 0, frsc: c ? `FRSC ${c.n}` : null, frscName: c ? frscCorridor(c.key)!.name : null });
  }
  return { who, rows: out };
}
