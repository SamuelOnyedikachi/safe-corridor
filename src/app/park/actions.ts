"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp } from "@/lib/auth";
import { isClerkFor } from "@/lib/permissions";
import { encrypt, hmac, ticketToken } from "@/lib/crypto";
import { normalizeNgPhone } from "@/lib/phone";
import { levelFromChecks, captureProblems, isIdType, cleanNin, ninProvider } from "@/lib/verification";
import { getVerificationSettings } from "@/lib/settings";
import { closeManifest } from "@/lib/manifest";
import type { PassengerChecks } from "@/db/schema";
import { tripCode } from "@/lib/codes";
import { audit } from "@/lib/audit";
import { sendOtp, checkOtp } from "@/lib/otp";
import { enqueue } from "@/lib/sms";
import { appendEvent } from "@/lib/incidents";

export type FormState = { error?: string; ok?: string; devCode?: string | null };

async function tripFor(tripId: string) {
  const v = await getActiveViewer();
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!v || !t || !isClerkFor(v, t.tenantId)) throw new Error("Forbidden");
  return { v, t };
}

const NewTrip = z.object({ tenantId: z.string().uuid(), routeId: z.string().uuid(), vehicleId: z.string().uuid(), driverUserId: z.string().uuid().optional().or(z.literal("")), parkId: z.string().uuid().optional().or(z.literal("")), destParkId: z.string().uuid().optional().or(z.literal("")), scheduledAt: z.string().min(10), fareNaira: z.string().optional() });

export async function createTrip(_: FormState, fd: FormData): Promise<FormState> {
  const v = await getActiveViewer();
  const p = NewTrip.safeParse(Object.fromEntries(fd));
  if (!v || !p.success) return { error: "Fill in route, vehicle and departure time." };
  if (!isClerkFor(v, p.data.tenantId)) return { error: "Not allowed for this operator." };
  const [veh] = await db.select().from(schema.vehicles).where(and(eq(schema.vehicles.id, p.data.vehicleId), eq(schema.vehicles.tenantId, p.data.tenantId)));
  const [rt] = await db.select().from(schema.routes).where(and(eq(schema.routes.id, p.data.routeId), eq(schema.routes.tenantId, p.data.tenantId)));
  if (!veh || !rt) return { error: "Vehicle or route not found for this operator." };
  if (!veh.active || !rt.active || veh.fleetStatus === "maintenance" || veh.fleetStatus === "decommissioned") return { error: "That vehicle or route is not available." };
  const { parseFareNaira } = await import("@/lib/money");
  const { departureBlock } = await import("@/lib/compliance");
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, p.data.tenantId));
  let driverDocs = null;
  if (p.data.driverUserId) {
    const [d] = await db.select({ d: schema.drivers, u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.userId, p.data.driverUserId));
    if (d) driverDocs = { name: d.u.displayName, licenseExpires: d.d.licenseExpires, ninVerified: d.d.ninVerified };
  }
  const blocked = departureBlock(tenant?.settings, veh, driverDocs);
  if (blocked) return { error: blocked };
  const at = new Date(p.data.scheduledAt + (p.data.scheduledAt.length <= 16 ? ":00+01:00" : ""));
  if (Number.isNaN(at.getTime())) return { error: "Invalid departure time." };
  const fareKobo = p.data.fareNaira ? parseFareNaira(p.data.fareNaira) : (rt.fareKobo ?? null);
  if (p.data.fareNaira && fareKobo == null) return { error: "Fare must be a naira amount, e.g. 22000." };
  const [trip] = await db.insert(schema.trips).values({ tenantId: p.data.tenantId, routeId: rt.id, vehicleId: veh.id, driverUserId: p.data.driverUserId || null, parkId: p.data.parkId || null, destParkId: p.data.destParkId || rt.destParkId || null, fareKobo, code: tripCode(), scheduledAt: at, status: "boarding" }).returning();
  await audit(v.user.id, "trip_create", "trip", trip.id, null, await clientIp());
  redirect(`/park/trips/${trip.id}`);
}

const Pax = z.object({
  seatNo: z.coerce.number().int().min(1).max(80), name: z.string().trim().min(2).max(80), phone: z.string().optional(),
  nokName: z.string().trim().min(2).max(80), nokPhone: z.string().min(7), nokRelationship: z.string().max(30).optional(),
  ageBand: z.string().max(10).optional(), guardianSeat: z.coerce.number().int().optional().or(z.literal("")), consent: z.literal("on"),
  fareNaira: z.string().optional(), paymentMethod: z.string().optional(), paymentRef: z.string().max(40).optional(),
  nin: z.string().max(20).optional(), photoIdSeen: z.string().optional(), photoIdType: z.string().optional(),
});

export async function addPassenger(tripId: string, _: FormState, fd: FormData): Promise<FormState> {
  const { v, t } = await tripFor(tripId);
  if (!["scheduled", "boarding"].includes(t.status) || t.manifestClosedAt) return { error: "Trip has departed. Manifest is closed." };
  const p = Pax.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0]?.path[0] === "consent" ? "The passenger must agree to the privacy notice." : "Check seat, name and next of kin." };
  const phone = p.data.phone ? normalizeNgPhone(p.data.phone) : null;
  if (p.data.phone && !phone) return { error: "Passenger phone is not a valid Nigerian number." };
  const nok = normalizeNgPhone(p.data.nokPhone);
  if (!nok) return { error: "Next-of-kin phone is not a valid Nigerian number." };
  if (phone && phone === nok) return { error: "Next of kin must be a different phone from the passenger." };
  const nin = cleanNin(p.data.nin);
  if (p.data.nin?.trim() && nin.length !== 11) return { error: "NIN must be 11 digits." };
  const vs = await getVerificationSettings();
  const photo = vs.photoId !== "off" && p.data.photoIdSeen === "on";
  if (photo && !isIdType(p.data.photoIdType)) return { error: "Pick the type of photo ID you saw." };
  const capture = captureProblems(vs, { phone: !!phone, nin: !!nin, photoId: photo });
  if (capture) return { error: capture };
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, t.vehicleId));
  if (p.data.seatNo > veh.seats) return { error: `This vehicle has ${veh.seats} seats.` };
  const held = await db.select({ id: schema.bookings.id }).from(schema.bookings).where(and(eq(schema.bookings.tripId, tripId), eq(schema.bookings.seatNo, p.data.seatNo), inArray(schema.bookings.status, ["held", "paid", "deposit_paid"]), sql`(${schema.bookings.status} = 'paid' or ${schema.bookings.holdExpiresAt} > now())`));
  if (held.length) return { error: `Seat ${p.data.seatNo} is held by an online booking.` };
  const minor = p.data.ageBand === "child";
  if (minor && !p.data.guardianSeat) return { error: "A child needs the seat number of the accompanying adult." };
  const now = new Date().toISOString();
  const checks: PassengerChecks = { ...(phone ? { phonePresent: true } : {}), ...(photo ? { photoId: { type: String(p.data.photoIdType), at: now, by: v.user.id } } : {}) };
  try {
    const { parseFareNaira, parsePaymentMethod } = await import("@/lib/money");
    const [row] = await db.insert(schema.passengers).values({
      tripId, seatNo: p.data.seatNo, nameEnc: encrypt(p.data.name), phoneEnc: phone ? encrypt(phone) : null, phoneHash: phone ? hmac(phone, "phone") : null,
      nokNameEnc: encrypt(p.data.nokName), nokPhoneEnc: encrypt(nok), nokRelationship: p.data.nokRelationship || null, ageBand: p.data.ageBand || "adult",
      guardianSeat: p.data.guardianSeat ? Number(p.data.guardianSeat) : null, verificationLevel: 0, source: "staff", createdBy: v.user.id,
      ninEnc: nin ? encrypt(nin) : null, ninHash: nin ? hmac(nin, "nin") : null, checks, photoIdType: photo ? String(p.data.photoIdType) : null,
      farePaidKobo: parseFareNaira(p.data.fareNaira ?? "") ?? t.fareKobo ?? (await db.select().from(schema.routes).where(eq(schema.routes.id, t.routeId)).then((r) => r[0]?.fareKobo ?? null)),
      paymentMethod: parsePaymentMethod(p.data.paymentMethod ?? "") ?? null,
      paymentRef: p.data.paymentRef?.trim() || null,
    }).returning({ id: schema.passengers.id });
    await audit(v.user.id, "passenger_add", "passenger", row.id, [nin ? "nin" : null, photo ? `photo_id:${p.data.photoIdType}` : null].filter(Boolean).join(" ") || null, await clientIp());
  } catch { return { error: `Seat ${p.data.seatNo} is already taken.` }; }
  void import("@/lib/tripJoins").then((m) => m.notifyManifestJoins(tripId)).catch(() => null);
  revalidatePath(`/park/trips/${tripId}`);
  return { ok: `Seat ${p.data.seatNo} added.` };
}

async function passengerFor(pid: string) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, pid));
  if (!p) throw new Error("Not found");
  const ctx = await tripFor(p.tripId);
  return { ...ctx, p };
}

async function addCheck(pid: string, patch: PassengerChecks) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, pid));
  const checks = { ...(p.checks ?? {}), ...patch };
  const lvl = Math.max(p.verificationLevel, levelFromChecks(checks));
  await db.update(schema.passengers).set({ checks, verificationLevel: lvl, ninVerified: checks.nin?.status === "verified" || p.ninVerified }).where(eq(schema.passengers.id, pid));
}
const openFor = (t: { status: string; manifestClosedAt: Date | null }) => ["scheduled", "boarding"].includes(t.status) && !t.manifestClosedAt;

export async function sendPassengerOtp(pid: string): Promise<FormState> {
  const { p, t } = await passengerFor(pid);
  if (!openFor(t)) return { error: "Manifest is closed." };
  if ((await getVerificationSettings()).phoneOtp === "off") return { error: "Phone OTP is switched off in the platform settings." };
  const { decrypt } = await import("@/lib/crypto");
  const phone = decrypt(p.phoneEnc);
  if (!phone) return { error: "No passenger phone." };
  const r = await sendOtp(phone, "passenger:" + pid);
  if (r.limited) return { error: "Too many codes. Wait, then try again." };
  return { ok: "Code sent.", devCode: r.devCode };
}

export async function verifyPassengerOtp(pid: string, code: string): Promise<FormState> {
  const { p, t } = await passengerFor(pid);
  const { decrypt } = await import("@/lib/crypto");
  if (!(await checkOtp(decrypt(p.phoneEnc), "passenger:" + pid, code))) return { error: "Wrong or expired code." };
  await addCheck(pid, { phoneOtp: { at: new Date().toISOString() } });
  revalidatePath(`/park/trips/${t.id}`);
  return { ok: "Phone verified (L2)." };
}

export async function confirmNok(pid: string) {
  const { v, t } = await passengerFor(pid);
  if (!openFor(t) || (await getVerificationSettings()).nokCall === "off") return;
  await addCheck(pid, { nokCall: { at: new Date().toISOString(), by: v.user.id } });
  await audit(v.user.id, "nok_confirmed_by_call", "passenger", pid, null, await clientIp());
  revalidatePath(`/park/trips/${t.id}`);
}

/** L3: checks the stored NIN with the configured provider. With NIN_PROVIDER=none it records "unavailable" and boarding carries on. */
export async function verifyPassengerNin(pid: string): Promise<FormState> {
  const { v, p, t } = await passengerFor(pid);
  if (!openFor(t)) return { error: "Manifest is closed." };
  if ((await getVerificationSettings()).nin === "off") return { error: "NIN checks are switched off in the platform settings." };
  if (!p.ninEnc) return { error: "No NIN recorded for this passenger." };
  const { decrypt } = await import("@/lib/crypto");
  const r = await ninProvider().verify(decrypt(p.ninEnc), decrypt(p.nameEnc));
  await addCheck(pid, { nin: { status: r.status, at: new Date().toISOString(), provider: r.provider } });
  await audit(v.user.id, "nin_check", "passenger", pid, `${r.provider}:${r.status}`, await clientIp());
  revalidatePath(`/park/trips/${t.id}`);
  return r.status === "verified" ? { ok: "NIN verified (L3)." } : r.status === "unavailable" ? { ok: "NIN service unavailable. Boarding continues." } : { error: `NIN ${r.status.replace("_", " ")}. Ask the passenger to recheck, or record a photo ID instead.` };
}

/** Clerk saw a photo ID after the passenger was added. */
export async function markPhotoId(pid: string, type: string): Promise<FormState> {
  const { v, t } = await passengerFor(pid);
  if (!openFor(t)) return { error: "Manifest is closed." };
  if (!isIdType(type)) return { error: "Pick an ID type." };
  await addCheck(pid, { photoId: { type, at: new Date().toISOString(), by: v.user.id } });
  await db.update(schema.passengers).set({ photoIdType: type }).where(eq(schema.passengers.id, pid));
  revalidatePath(`/park/trips/${t.id}`);
  return { ok: "Photo ID recorded." };
}

export async function setBoarding(pid: string, status: "booked" | "boarded" | "no_show") {
  const { t } = await passengerFor(pid);
  if (!openFor(t)) return;
  await db.update(schema.passengers).set({ boardingStatus: status, boardedAt: status === "boarded" ? new Date() : null }).where(eq(schema.passengers.id, pid));
  if (status === "boarded") {
    const { sendSafetyLink } = await import("@/lib/familyLinks");
    await sendSafetyLink(pid, await clientIp()).catch((e) => console.error("[safety-link]", e));
  }
  revalidatePath(`/park/trips/${t.id}`);
}

/** For passengers without a phone: their ticket link (with SOS) goes to their next of kin. */
export async function smsTicketToNok(pid: string): Promise<FormState> {
  const { p, t } = await passengerFor(pid);
  const { decrypt } = await import("@/lib/crypto");
  const url = `${process.env.APP_URL ?? ""}/ticket/${p.id}?t=${ticketToken(p.id)}`;
  await enqueue({ to: decrypt(p.nokPhoneEnc), purpose: "ticket_to_nok", body: `Safe Corridor: ${decrypt(p.nameEnc).split(" ")[0]} is travelling on trip ${t.code}. Check status: ${url}` });
  return { ok: "Ticket link sent to next of kin." };
}

export async function departTrip(tripId: string): Promise<FormState> {
  const { v, t } = await tripFor(tripId);
  if (t.status === "departed") return { ok: "Already departed." };
  const { departureGate } = await import("@/lib/departure");
  const gate = await departureGate(t);
  if (gate.error) return { error: gate.error };
  const pax = gate.pax;
  // Conditional on the status, so a geofence auto-departure that got there first is never departed twice.
  const moved = await db.update(schema.trips).set({ status: "departed", departedAt: new Date(), departedBy: "staff" })
    .where(and(eq(schema.trips.id, tripId), inArray(schema.trips.status, ["scheduled", "boarding"]))).returning({ id: schema.trips.id });
  if (!moved.length) return { ok: "Already departed." };
  const ip = await clientIp();
  const closed = await closeManifest(tripId, v.user.id, ip);
  await audit(v.user.id, "trip_depart", "trip", tripId, `${pax.length} pax`, ip);
  const { publishLive } = await import("@/lib/bus");
  await publishLive("trip", { tripId });
  revalidatePath("/park"); revalidatePath(`/park/trips/${tripId}`);
  return { ok: `Departed. Manifest sealed (SHA-256 ${String(closed.sha256).slice(0, 12)}…).` };
}

export async function arriveTrip(tripId: string) {
  const { v, t } = await tripFor(tripId);
  if (t.status !== "departed") return;
  await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "staff" }).where(eq(schema.trips.id, tripId));
  const { expireFamilyLinksForTrip } = await import("@/lib/familyLinks");
  await expireFamilyLinksForTrip(tripId);
  const open = await db.select().from(schema.incidents).where(and(eq(schema.incidents.tripId, t.id), eq(schema.incidents.status, "open")));
  for (const i of open) await appendEvent(i.id, "note", v.user.id, "Trip marked arrived by park staff.");
  revalidatePath(`/park/trips/${tripId}`);
}

export async function confirmManifestRows(tripId: string, fd: FormData): Promise<FormState> {
  const { v, t } = await tripFor(tripId);
  if (!["scheduled", "boarding"].includes(t.status) || t.manifestClosedAt) return { error: "Trip has departed. Manifest is closed." };
  const n = Number(fd.get("count") ?? 0);
  if (!Number.isInteger(n) || n < 1 || n > 80) return { error: "Nothing to add." };
  let added = 0, skipped = 0;
  for (let i = 0; i < n; i++) {
    if (fd.get(`inc-${i}`) !== "on") continue;
    const one = new FormData();
    one.set("seatNo", String(fd.get(`seat-${i}`) ?? ""));
    one.set("name", String(fd.get(`name-${i}`) ?? ""));
    one.set("phone", String(fd.get(`phone-${i}`) ?? ""));
    one.set("nokName", String(fd.get(`nokName-${i}`) ?? ""));
    one.set("nokPhone", String(fd.get(`nokPhone-${i}`) ?? ""));
    one.set("consent", "on");
    const r = await addPassenger(tripId, {}, one);
    if (r && "ok" in r && r.ok) added++; else skipped++;
  }
  if (!added) return { error: skipped ? "No rows could be added. Check seats, names and next of kin." : "No rows selected." };
  await audit(v.user.id, "manifest_snap_confirm", "trip", tripId, `added=${added} skipped=${skipped}`, await clientIp());
  return { ok: `Added ${added} passenger${added === 1 ? "" : "s"} from the paper manifest${skipped ? ` (${skipped} skipped)` : ""}.` };
}
