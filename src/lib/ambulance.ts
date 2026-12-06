import { z } from "zod";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { hashPassword, tempPassword } from "./auth";
import { audit } from "./audit";
import { encryptBytes } from "./crypto";
import { haversineM, type LngLat } from "./geo";
import { appendEvent } from "./incidents";
import { normalizeNgPhone, toE164Ng } from "./phone";
import { normalizeEmail } from "./loginIdent";
import { nearestTown } from "./towns";
import { matchState, lgasOf } from "./ngGeo";
import { placeCentre } from "./areas";
import { AMBULANCE_STEPS, getAmbulanceVerification, getSettings, type AmbulanceStep } from "./settings";

/**
 * Ambulance services on the highways. Private and government providers apply at /ambulance/join; the super admin verifies them
 * (configurable checks, like passenger verification). A verified provider gets its own "ambulance" organisation and a crew login
 * for the Ambulance app (/app/ambulance), where it receives dispatch requests from the control room, accepts or declines, updates
 * its status and shares its live position for the job. Crews see only the incidents they were sent to, and no passenger names.
 */
export const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const MAX_DOC_BYTES = 5_000_000;
export const DISPATCH_STATUSES = ["requested", "accepted", "declined", "en_route", "on_scene", "transporting", "done", "cancelled"] as const;
export type AmbulanceStatus = (typeof DISPATCH_STATUSES)[number];
export const OPEN_DISPATCH: AmbulanceStatus[] = ["requested", "accepted", "en_route", "on_scene", "transporting"];
export const STATUS_LABEL: Record<AmbulanceStatus, string> = { requested: "Requested", accepted: "Accepted", declined: "Declined", en_route: "On the way", on_scene: "On scene", transporting: "Taking patient to hospital", done: "Done", cancelled: "Cancelled" };
/** Status moves a crew may make from each status. */
const NEXT: Record<string, AmbulanceStatus[]> = { accepted: ["en_route", "on_scene"], en_route: ["on_scene"], on_scene: ["transporting", "done"], transporting: ["done"] };

const s = (max: number) => z.string().trim().max(max);
export const Application = z.object({
  orgName: s(120).min(3, "Give the organisation name."),
  providerType: z.enum(["government", "private"], { message: "Choose government or private." }),
  contactName: s(80).min(3, "Give a contact person."),
  contactEmail: z.string().trim().toLowerCase().email("Give a valid email address.").max(120),
  phones: z.array(z.string()).min(1).max(3),
  baseState: s(40).min(2, "Choose the state of your base."),
  baseLga: s(60).optional().nullable(),
  baseAddress: s(200).optional().nullable(),
  baseLat: z.number().min(3.5).max(14.5).optional().nullable(),
  baseLon: z.number().min(2).max(15.5).optional().nullable(),
  highways: z.array(s(80)).max(20).default([]),
  coverageKm: z.number().int().min(5).max(300).default(50),
  units: z.number().int().min(1).max(200).default(1),
  is24h: z.boolean().default(true),
  hours: s(120).optional().nullable(),
  licenceNo: s(60).optional().nullable(),
});
export type ApplicationInput = z.input<typeof Application>;

export async function submitApplication(input: ApplicationInput, docs: { name: string; mime: string; bytes: Buffer; label?: string }[]): Promise<{ error: string } | { ok: string; id: string }> {
  if (!(await getSettings()).ambulanceOnboarding) return { error: "Ambulance onboarding is closed right now. Call the help line." };
  const p = Application.safeParse(input);
  if (!p.success) return { error: p.error.issues[0].message };
  const d = p.data;
  const phones = [...new Set(d.phones.map((x) => normalizeNgPhone(x)).filter((x): x is string => !!x))];
  if (!phones.length) return { error: "Give at least one Nigerian phone number the control room can call 24/7." };
  const st = matchState(d.baseState).value;
  if (!st) return { error: "Choose the state of your base." };
  const lga = d.baseLga ? lgasOf(st).find((x) => x.toLowerCase() === d.baseLga!.toLowerCase()) ?? null : null;
  let at: LngLat | null = d.baseLat != null && d.baseLon != null ? [d.baseLon, d.baseLat] : null;
  at ??= placeCentre(st, lga);
  if (!at) return { error: "Drop a pin on your base, or choose its LGA." };
  if (docs.length > 3) return { error: "Upload at most 3 documents." };
  if (docs.reduce((n, f) => n + f.bytes.length, 0) > 7_500_000) return { error: "The documents together must be under 7.5 MB." };
  for (const f of docs) {
    if (!(DOC_TYPES as readonly string[]).includes(f.mime)) return { error: `${f.name}: upload a PDF, JPG or PNG.` };
    if (f.bytes.length > MAX_DOC_BYTES) return { error: `${f.name} is larger than 5 MB.` };
  }
  const [dupe] = await db.select({ id: schema.ambulanceProviders.id }).from(schema.ambulanceProviders)
    .where(and(sql`lower(${schema.ambulanceProviders.orgName}) = ${d.orgName.toLowerCase()}`, eq(schema.ambulanceProviders.baseState, st), ne(schema.ambulanceProviders.status, "rejected")));
  if (dupe) return { error: "An application for this organisation in this state is already in. We will call you." };
  const [row] = await db.insert(schema.ambulanceProviders).values({
    orgName: d.orgName, providerType: d.providerType, contactName: d.contactName, contactEmail: d.contactEmail, phones, baseState: st, baseLga: lga,
    baseAddress: d.baseAddress || null, baseLat: at[1], baseLon: at[0], highways: d.highways.join("; ") || null, coverageKm: d.coverageKm, units: d.units,
    is24h: d.is24h, hours: d.is24h ? null : d.hours || null, licenceNo: d.licenceNo || null, status: "pending",
  }).returning({ id: schema.ambulanceProviders.id });
  for (const f of docs) {
    await db.insert(schema.ambulanceDocuments).values({ providerId: row.id, label: f.label ?? "licence", name: f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 100), mime: f.mime, size: f.bytes.length, dataEnc: encryptBytes(f.bytes) });
  }
  await audit(null, "ambulance_apply", "ambulance_provider", row.id, `${d.providerType}: ${d.orgName} (${st}), ${docs.length} document(s)`, null);
  return { ok: "Application received. The Safe Corridor team will call one of your numbers to verify it.", id: row.id };
}

/* ---------------- Verification (super admin) ---------------- */

export async function missingSteps(checks: Record<string, unknown>): Promise<AmbulanceStep[]> {
  const cfg = await getAmbulanceVerification();
  return AMBULANCE_STEPS.filter((k) => cfg[k] === "required" && !checks[k]);
}

export async function setCheck(v: Viewer, id: string, step: AmbulanceStep, done: boolean, note?: string | null) {
  const [p] = await db.select().from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.id, id));
  if (!p) return { error: "Not found." };
  const checks = { ...p.checks };
  if (done) checks[step] = { at: new Date().toISOString(), by: v.user.id, note: note?.slice(0, 200) ?? null }; else delete checks[step];
  await db.update(schema.ambulanceProviders).set({ checks, updatedAt: new Date() }).where(eq(schema.ambulanceProviders.id, id));
  await audit(v.user.id, done ? "ambulance_check" : "ambulance_uncheck", "ambulance_provider", id, step, null);
  return { ok: "Saved." };
}

const slug = (x: string) => x.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ambulance";

/** Verify: creates (or reuses) the provider's "ambulance" organisation and one crew login with a one-time password. */
export async function verifyProvider(v: Viewer, id: string): Promise<{ error: string } | { ok: string; username?: string; password?: string }> {
  if (!v.isSuperAdmin) return { error: "Super admin only." };
  const [p] = await db.select().from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.id, id));
  if (!p) return { error: "Not found." };
  const missing = await missingSteps(p.checks);
  if (missing.length) return { error: `Complete the required checks first: ${missing.join(", ")}.` };
  let tenantId = p.tenantId;
  if (!tenantId) {
    let sl = `amb-${slug(p.orgName)}`;
    if ((await db.select({ id: schema.tenants.id }).from(schema.tenants).where(eq(schema.tenants.slug, sl))).length) sl = `${sl}-${Math.random().toString(36).slice(2, 6)}`;
    const [t] = await db.insert(schema.tenants).values({ name: p.orgName, slug: sl, type: "ambulance", state: p.baseState, phone: p.phones[0] ?? null, controlRoom: "auto" }).returning({ id: schema.tenants.id });
    tenantId = t.id;
  }
  await db.update(schema.ambulanceProviders).set({ status: "verified", tenantId, reviewedBy: v.user.id, reviewedAt: new Date(), rejectReason: null, updatedAt: new Date() }).where(eq(schema.ambulanceProviders.id, id));
  const [hasCrew] = await db.select({ id: schema.memberships.id }).from(schema.memberships).where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.role, "ambulance")));
  let out: { ok: string; username?: string; password?: string } = { ok: `${p.orgName} is verified.` };
  if (!hasCrew) {
    let username = slug(p.orgName).replace(/-/g, "").slice(0, 16) + "-crew";
    if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, username))).length) username = `${username}${Math.floor(Math.random() * 900 + 100)}`;
    const password = tempPassword();
    const email = p.contactEmail ? normalizeEmail(p.contactEmail) : null;
    const phone = p.phones[0] ? toE164Ng(p.phones[0]) : null;
    const emailFree = !email || !(await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email))).length;
    const phoneFree = !phone || !(await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.phone, phone))).length;
    const [u] = await db.insert(schema.users).values({ username, displayName: p.contactName, phone: phoneFree ? phone : null, email: emailFree ? email : null, passwordHash: await hashPassword(password), mustChangePassword: true, createdBy: v.user.id }).returning({ id: schema.users.id });
    await db.insert(schema.memberships).values({ userId: u.id, tenantId, role: "ambulance" });
    out = { ok: `${p.orgName} is verified. Crew login @${username} created for the Ambulance app (/app/ambulance).`, username, password };
  }
  await audit(v.user.id, "ambulance_verify", "ambulance_provider", id, p.orgName, null);
  return out;
}

export async function setProviderStatus(v: Viewer, id: string, status: "rejected" | "suspended" | "pending", reason: string | null) {
  if (!v.isSuperAdmin) return { error: "Super admin only." };
  const r = await db.update(schema.ambulanceProviders).set({ status, rejectReason: reason?.slice(0, 200) ?? null, reviewedBy: v.user.id, reviewedAt: new Date(), updatedAt: new Date() }).where(eq(schema.ambulanceProviders.id, id)).returning({ name: schema.ambulanceProviders.orgName });
  if (!r.length) return { error: "Not found." };
  await audit(v.user.id, `ambulance_${status}`, "ambulance_provider", id, reason, null);
  return { ok: `${r[0].name}: ${status}.` };
}

/* ---------------- Control room: nearest ambulances and dispatch ---------------- */

/** Verified, available providers whose base (or live position on a current job) is within the search radius or their own coverage. */
export async function nearestAmbulances(p: LngLat, limit = 5) {
  const { ambulanceRadiusKm } = await getSettings();
  const rows = await db.select().from(schema.ambulanceProviders).where(and(eq(schema.ambulanceProviders.status, "verified"), sql`${schema.ambulanceProviders.tenantId} is not null`));
  const busy = rows.length ? await db.select({ providerId: schema.dispatches.providerId, n: sql<number>`count(*)::int` }).from(schema.dispatches)
    .where(and(eq(schema.dispatches.kind, "ambulance"), inArray(schema.dispatches.status, OPEN_DISPATCH), inArray(schema.dispatches.providerId, rows.map((r) => r.id)))).groupBy(schema.dispatches.providerId) : [];
  const busyBy = new Map(busy.map((b) => [b.providerId, b.n]));
  return rows.map((r) => ({ ...r, distanceM: haversineM(p, [r.baseLon, r.baseLat]), activeJobs: busyBy.get(r.id) ?? 0 }))
    .filter((r) => r.distanceM <= Math.max(r.coverageKm, ambulanceRadiusKm) * 1000)
    .sort((a, b) => Number(b.available) - Number(a.available) || Number(a.activeJobs >= a.units) - Number(b.activeJobs >= b.units) || a.distanceM - b.distanceM)
    .slice(0, limit);
}

/** Approved hospitals (and health centres) nearest the incident, for the "take the patient to" choice. */
export async function nearestHospitals(p: LngLat, limit = 5) {
  const { hospitalNearKm } = await getSettings();
  const km = Math.max(hospitalNearKm, 30), dLat = km / 110, dLon = dLat / Math.max(0.3, Math.cos((p[1] * Math.PI) / 180));
  const rows = await db.select().from(schema.landmarks).where(and(eq(schema.landmarks.active, true), eq(schema.landmarks.reviewStatus, "approved"), inArray(schema.landmarks.kind, ["hospital", "health"]),
    sql`${schema.landmarks.lat} between ${p[1] - dLat} and ${p[1] + dLat} and ${schema.landmarks.lon} between ${p[0] - dLon} and ${p[0] + dLon}`));
  return rows.map((l) => ({ ...l, distanceM: haversineM(p, [l.lon, l.lat]) })).sort((a, b) => Number(a.kind !== "hospital") - Number(b.kind !== "hospital") || a.distanceM - b.distanceM).slice(0, limit);
}

export async function dispatchAmbulance(v: Viewer, incidentId: string, providerId: string, opts: { hospitalId?: string | null; note?: string | null }) {
  const [inc] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
  if (!inc) return { error: "Incident not found." };
  if (!["open", "acknowledged", "confirmed"].includes(inc.status)) return { error: "The incident is closed." };
  const [p] = await db.select().from(schema.ambulanceProviders).where(and(eq(schema.ambulanceProviders.id, providerId), eq(schema.ambulanceProviders.status, "verified")));
  if (!p || !p.tenantId) return { error: "That ambulance service is not verified." };
  const [open] = await db.select({ id: schema.dispatches.id }).from(schema.dispatches).where(and(eq(schema.dispatches.incidentId, incidentId), eq(schema.dispatches.providerId, providerId), inArray(schema.dispatches.status, OPEN_DISPATCH)));
  if (open) return { error: `${p.orgName} has already been asked for this incident.` };
  let hospital: { id: string; name: string } | null = null;
  if (opts.hospitalId) {
    const [h] = await db.select({ id: schema.landmarks.id, name: schema.landmarks.name }).from(schema.landmarks).where(and(eq(schema.landmarks.id, opts.hospitalId), eq(schema.landmarks.reviewStatus, "approved")));
    hospital = h ?? null;
  }
  const at: LngLat | null = inc.lat != null && inc.lon != null ? [inc.lon, inc.lat] : null;
  const distanceM = at ? Math.round(haversineM(at, [p.baseLon, p.baseLat])) : null;
  const [d] = await db.insert(schema.dispatches).values({
    incidentId, agencyTenantId: p.tenantId, kind: "ambulance", providerId, unit: p.orgName, status: "requested", notes: opts.note?.slice(0, 300) || null,
    hospitalLandmarkId: hospital?.id ?? null, hospitalName: hospital?.name ?? null, distanceM, createdBy: v.user.id,
  }).returning({ id: schema.dispatches.id });
  await appendEvent(incidentId, "ambulance_requested", v.user.id, `Ambulance requested from ${p.orgName}${distanceM != null ? ` (${(distanceM / 1000).toFixed(0)} km away)` : ""}${hospital ? `, to ${hospital.name}` : ""}.`, { dispatchId: d.id, providerId });
  const near = at ? nearestTown(at) : null;
  const { enqueue } = await import("./sms");
  for (const ph of p.phones.slice(0, 2)) {
    await enqueue({ to: ph, purpose: "ambulance_dispatch", incidentId, body: `Safe Corridor: ambulance needed${near ? ` near ${near.name}, ${near.state}` : ""}. Open the Ambulance app to accept: ${(process.env.APP_URL ?? "").replace(/\/$/, "")}/app/ambulance` });
  }
  await audit(v.user.id, "ambulance_dispatch", "incident", incidentId, p.orgName, null);
  try { const { publishLive } = await import("./bus"); await publishLive("incident", { incidentId }); } catch { /* best effort */ }
  return { ok: `Request sent to ${p.orgName}. They accept in their app; you will see it here.`, id: d.id };
}

export async function cancelAmbulance(v: Viewer, dispatchId: string, reason: string | null) {
  const [d] = await db.select().from(schema.dispatches).where(and(eq(schema.dispatches.id, dispatchId), eq(schema.dispatches.kind, "ambulance")));
  if (!d) return { error: "Not found." };
  if (!OPEN_DISPATCH.includes(d.status as AmbulanceStatus)) return { error: "Already closed." };
  await db.update(schema.dispatches).set({ status: "cancelled", closedAt: new Date(), declineReason: reason?.slice(0, 200) ?? null, updatedAt: new Date() }).where(eq(schema.dispatches.id, dispatchId));
  await appendEvent(d.incidentId, "ambulance_cancelled", v.user.id, `Ambulance request to ${d.unit} cancelled${reason ? `: ${reason}` : ""}.`);
  return { ok: "Cancelled." };
}

/* ---------------- Ambulance app (crew) ---------------- */

export function crewTenantIds(v: Viewer) { return v.memberships.filter((m) => m.role === "ambulance").map((m) => m.tenantId); }

export async function crewProvider(v: Viewer) {
  const ids = crewTenantIds(v);
  if (!ids.length) return null;
  const [p] = await db.select().from(schema.ambulanceProviders).where(inArray(schema.ambulanceProviders.tenantId, ids)).limit(1);
  return p ?? null;
}

/** The crew's jobs: incident type, severity, exact incident position, nearest town, people on board (a count) and hospitals. */
export async function crewJobs(v: Viewer, opts: { open?: boolean; limit?: number } = {}) {
  const p = await crewProvider(v);
  if (!p) return { provider: null, jobs: [] };
  const rows = await db.select({ d: schema.dispatches, i: schema.incidents }).from(schema.dispatches).innerJoin(schema.incidents, eq(schema.incidents.id, schema.dispatches.incidentId))
    .where(and(eq(schema.dispatches.providerId, p.id), opts.open ? inArray(schema.dispatches.status, OPEN_DISPATCH) : sql`true`)).orderBy(desc(schema.dispatches.createdAt)).limit(opts.limit ?? 30);
  const jobs = [];
  for (const { d, i } of rows) {
    const at: LngLat | null = i.lat != null && i.lon != null ? [i.lon, i.lat] : null;
    const [{ n }] = i.tripId ? await db.select({ n: sql<number>`count(*)::int` }).from(schema.passengers).where(eq(schema.passengers.tripId, i.tripId)) : [{ n: 0 }];
    jobs.push({
      id: d.id, status: d.status as AmbulanceStatus, createdAt: d.createdAt, acceptedAt: d.acceptedAt, note: d.notes, hospitalName: d.hospitalName, distanceM: d.distanceM,
      incident: { id: i.id, trigger: i.trigger, severity: i.severity, at, near: at ? nearestTown(at) : null, onBoard: n, raisedAt: i.createdAt },
      // Hospitals only while the job is live (a closed job does not need them).
      hospitals: at && OPEN_DISPATCH.includes(d.status as AmbulanceStatus) ? (await nearestHospitals(at, 3)).map((h) => ({ id: h.id, name: h.name, phone: h.phone, distanceM: Math.round(h.distanceM), lat: h.lat, lon: h.lon, verified: h.verified })) : [],
    });
  }
  return { provider: p, jobs };
}

async function ownDispatch(v: Viewer, id: string) {
  const p = await crewProvider(v);
  if (!p || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [d] = await db.select().from(schema.dispatches).where(and(eq(schema.dispatches.id, id), eq(schema.dispatches.providerId, p.id)));
  return d ? { d, p } : null;
}

export async function crewRespond(v: Viewer, id: string, accept: boolean, reason?: string | null) {
  const own = await ownDispatch(v, id);
  if (!own) return { error: "Not your job." };
  if (own.d.status !== "requested") return { error: "This request has already been answered." };
  const now = new Date();
  await db.update(schema.dispatches).set(accept ? { status: "accepted", acceptedAt: now, responderUserId: v.user.id, updatedAt: now } : { status: "declined", declinedAt: now, declineReason: reason?.slice(0, 200) || "Not available", closedAt: now, responderUserId: v.user.id, updatedAt: now }).where(eq(schema.dispatches.id, id));
  await appendEvent(own.d.incidentId, accept ? "ambulance_accepted" : "ambulance_declined", v.user.id, accept ? `${own.p.orgName} accepted the ambulance request.` : `${own.p.orgName} declined: ${reason || "not available"}.`);
  await audit(v.user.id, accept ? "ambulance_accept" : "ambulance_decline", "dispatch", id, reason ?? null, null);
  try { const { publishLive } = await import("./bus"); await publishLive("incident", { incidentId: own.d.incidentId }); } catch { /* best effort */ }
  return { ok: accept ? "Accepted. Share your location while you drive." : "Declined. The control room has been told." };
}

export async function crewStatus(v: Viewer, id: string, status: AmbulanceStatus, hospital?: string | null) {
  const own = await ownDispatch(v, id);
  if (!own) return { error: "Not your job." };
  if (!(NEXT[own.d.status] ?? []).includes(status)) return { error: "That step is not possible now." };
  const now = new Date();
  await db.update(schema.dispatches).set({ status, updatedAt: now, ...(status === "done" ? { closedAt: now } : {}), ...(hospital ? { hospitalName: hospital.slice(0, 120) } : {}) }).where(eq(schema.dispatches.id, id));
  await appendEvent(own.d.incidentId, "ambulance_status", v.user.id, `${own.p.orgName}: ${STATUS_LABEL[status]}${hospital ? ` (${hospital})` : ""}.`);
  try { const { publishLive } = await import("./bus"); await publishLive("incident", { incidentId: own.d.incidentId }); } catch { /* best effort */ }
  return { ok: STATUS_LABEL[status] };
}

export async function crewLocation(v: Viewer, id: string, lat: number, lon: number) {
  if (!(lat > 3 && lat < 15 && lon > 2 && lon < 15.5)) return { error: "Bad position." };
  const own = await ownDispatch(v, id);
  if (!own || !["accepted", "en_route", "on_scene", "transporting"].includes(own.d.status)) return { error: "No live job." };
  await db.update(schema.dispatches).set({ lastLat: lat, lastLon: lon, lastFixAt: new Date() }).where(eq(schema.dispatches.id, id));
  return { ok: true };
}

export async function crewAvailability(v: Viewer, available: boolean) {
  const p = await crewProvider(v);
  if (!p) return { error: "No ambulance service on this account." };
  await db.update(schema.ambulanceProviders).set({ available, updatedAt: new Date() }).where(eq(schema.ambulanceProviders.id, p.id));
  await audit(v.user.id, "ambulance_availability", "ambulance_provider", p.id, available ? "available" : "unavailable", null);
  return { ok: available ? "You are shown as available." : "You are shown as not available." };
}

/** Ambulance requests on an incident, for the incident page and the control room. */
export async function incidentAmbulances(incidentId: string) {
  return db.select().from(schema.dispatches).where(and(eq(schema.dispatches.incidentId, incidentId), eq(schema.dispatches.kind, "ambulance"))).orderBy(desc(schema.dispatches.createdAt));
}
