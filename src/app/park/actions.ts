"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp } from "@/lib/auth";
import { isClerkFor } from "@/lib/permissions";
import { encrypt, hmac, ticketToken } from "@/lib/crypto";
import { normalizeNgPhone } from "@/lib/phone";
import { computeLevel } from "@/lib/verification";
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
});

export async function addPassenger(tripId: string, _: FormState, fd: FormData): Promise<FormState> {
  const { v, t } = await tripFor(tripId);
  if (!["scheduled", "boarding"].includes(t.status)) return { error: "Trip has departed. Manifest is closed." };
  const p = Pax.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0]?.path[0] === "consent" ? "The passenger must agree to the privacy notice." : "Check seat, name and next of kin." };
  const phone = p.data.phone ? normalizeNgPhone(p.data.phone) : null;
  if (p.data.phone && !phone) return { error: "Passenger phone is not a valid Nigerian number." };
  const nok = normalizeNgPhone(p.data.nokPhone);
  if (!nok) return { error: "Next-of-kin phone is not a valid Nigerian number." };
  if (phone && phone === nok) return { error: "Next of kin must be a different phone from the passenger." };
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, t.vehicleId));
  if (p.data.seatNo > veh.seats) return { error: `This vehicle has ${veh.seats} seats.` };
  const minor = p.data.ageBand === "child";
  if (minor && !p.data.guardianSeat) return { error: "A child needs the seat number of the accompanying adult." };
  try {
    const [row] = await db.insert(schema.passengers).values({
      tripId, seatNo: p.data.seatNo, nameEnc: encrypt(p.data.name), phoneEnc: phone ? encrypt(phone) : null, phoneHash: phone ? hmac(phone, "phone") : null,
      nokNameEnc: encrypt(p.data.nokName), nokPhoneEnc: encrypt(nok), nokRelationship: p.data.nokRelationship || null, ageBand: p.data.ageBand || "adult",
      guardianSeat: p.data.guardianSeat ? Number(p.data.guardianSeat) : null, verificationLevel: 0, source: "staff", createdBy: v.user.id,
      farePaidKobo: (await import("@/lib/money")).parseFareNaira(p.data.fareNaira ?? "") ?? t.fareKobo ?? (await db.select().from(schema.routes).where(eq(schema.routes.id, t.routeId)).then((r) => r[0]?.fareKobo ?? null)),
      paymentMethod: (await import("@/lib/money")).parsePaymentMethod(p.data.paymentMethod ?? "") ?? null,
      paymentRef: p.data.paymentRef?.trim() || null,
    }).returning({ id: schema.passengers.id });
    await audit(v.user.id, "passenger_add", "passenger", row.id, null, await clientIp());
  } catch { return { error: `Seat ${p.data.seatNo} is already taken.` }; }
  revalidatePath(`/park/trips/${tripId}`);
  return { ok: `Seat ${p.data.seatNo} added.` };
}

async function passengerFor(pid: string) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, pid));
  if (!p) throw new Error("Not found");
  const ctx = await tripFor(p.tripId);
  return { ...ctx, p };
}

async function relevel(pid: string, f: { otp?: boolean; nok?: boolean }) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, pid));
  const lvl = Math.max(p.verificationLevel, computeLevel({ passengerPhoneOtp: f.otp, nokConfirmed: f.nok, ninVerified: p.ninVerified }));
  await db.update(schema.passengers).set({ verificationLevel: lvl }).where(eq(schema.passengers.id, pid));
}

export async function sendPassengerOtp(pid: string): Promise<FormState> {
  const { p } = await passengerFor(pid);
  const { decrypt } = await import("@/lib/crypto");
  const phone = decrypt(p.phoneEnc);
  if (!phone) return { error: "No passenger phone." };
  const r = await sendOtp(phone, "passenger:" + pid);
  if (r.limited) return { error: "Three codes were sent in the last 10 minutes. Wait, then try again." };
  return { ok: "Code sent by SMS.", devCode: r.devCode };
}

export async function verifyPassengerOtp(pid: string, code: string): Promise<FormState> {
  const { p, t } = await passengerFor(pid);
  const { decrypt } = await import("@/lib/crypto");
  if (!(await checkOtp(decrypt(p.phoneEnc), "passenger:" + pid, code))) return { error: "Wrong or expired code." };
  await relevel(pid, { otp: true });
  revalidatePath(`/park/trips/${t.id}`);
  return { ok: "Phone verified (L2)." };
}

export async function confirmNok(pid: string) {
  const { v, t } = await passengerFor(pid);
  await relevel(pid, { nok: true });
  await audit(v.user.id, "nok_confirmed_by_call", "passenger", pid, null, await clientIp());
  revalidatePath(`/park/trips/${t.id}`);
}

export async function setBoarding(pid: string, status: "booked" | "boarded" | "no_show") {
  const { t } = await passengerFor(pid);
  await db.update(schema.passengers).set({ boardingStatus: status }).where(eq(schema.passengers.id, pid));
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
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, tripId));
  if (!pax.length) return { error: "Add passengers before departure." };
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, t.tenantId));
  const min = tenant.settings?.minVerification ?? 0;
  const low = pax.filter((p) => p.boardingStatus !== "no_show" && p.verificationLevel < min);
  if (low.length) return { error: `${low.length} passenger(s) below the operator's minimum verification (L${min}).` };
  const [veh] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, t.vehicleId));
  let driverDocs = null;
  if (t.driverUserId) {
    const [d] = await db.select({ d: schema.drivers, u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.userId, t.driverUserId));
    if (d) driverDocs = { name: d.u.displayName, licenseExpires: d.d.licenseExpires, ninVerified: d.d.ninVerified };
  }
  const { departureBlock } = await import("@/lib/compliance");
  const blocked = departureBlock(tenant.settings, veh, driverDocs);
  if (blocked) return { error: blocked };
  await db.update(schema.trips).set({ status: "departed", departedAt: new Date() }).where(eq(schema.trips.id, tripId));
  await audit(v.user.id, "trip_depart", "trip", tripId, `${pax.length} pax`, await clientIp());
  revalidatePath("/park"); revalidatePath(`/park/trips/${tripId}`);
  return { ok: "Trip departed. Control room is now watching." };
}

export async function arriveTrip(tripId: string) {
  const { v, t } = await tripFor(tripId);
  await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date() }).where(eq(schema.trips.id, tripId));
  const open = await db.select().from(schema.incidents).where(and(eq(schema.incidents.tripId, t.id), eq(schema.incidents.status, "open")));
  for (const i of open) await appendEvent(i.id, "note", v.user.id, "Trip marked arrived by park staff.");
  revalidatePath(`/park/trips/${tripId}`);
}
