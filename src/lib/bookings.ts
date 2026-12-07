import { randomBytes } from "crypto";
import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, encrypt, hmac, ticketToken } from "./crypto";
import { normalizeNgPhone } from "./phone";
import { getSettings } from "./settings";
import { cleanNin } from "./verification";
import { paymentProvider, providerProblems, PROVIDERS, providerName, type ProviderName } from "./payments";
import type { WebhookEvent } from "./payments/types";
import { audit } from "./audit";
import { depositFor } from "./cashDesk";

export const bookingRef = () => "SCB-" + randomBytes(5).toString("hex").toUpperCase();

/** Trips open for online booking: scheduled or boarding, manifest not closed, departing from 30 minutes ago to 7 days ahead. */
export async function bookableTrips(limit = 60) {
  const rows = await db.select({ t: schema.trips, r: schema.routes, seats: schema.vehicles.seats, plate: schema.vehicles.plate, operator: schema.tenants.name })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(and(inArray(schema.trips.status, ["scheduled", "boarding"]), isNull(schema.trips.manifestClosedAt), gt(schema.trips.scheduledAt, new Date(Date.now() - 30 * 60_000)), lt(schema.trips.scheduledAt, new Date(Date.now() + 7 * 86_400_000))))
    .orderBy(asc(schema.trips.scheduledAt)).limit(limit);
  const out = [];
  for (const x of rows) {
    const taken = await takenSeats(x.t.id);
    out.push({ id: x.t.id, code: x.t.code, origin: x.r.origin, destination: x.r.destination, operator: x.operator, plate: x.plate, scheduledAt: x.t.scheduledAt, seats: x.seats, free: Math.max(0, x.seats - taken.length), fareKobo: x.t.fareKobo ?? x.r.fareKobo ?? null, taken });
  }
  return out;
}

export async function takenSeats(tripId: string) {
  const pax = await db.select({ s: schema.passengers.seatNo }).from(schema.passengers).where(eq(schema.passengers.tripId, tripId));
  const live = await db.select({ s: schema.bookings.seatNo }).from(schema.bookings).where(and(eq(schema.bookings.tripId, tripId), inArray(schema.bookings.status, ["held", "paid", "deposit_paid"]), sql`(${schema.bookings.status} in ('paid','deposit_paid') or ${schema.bookings.holdExpiresAt} > now())`));
  return [...new Set([...pax.map((p) => p.s), ...live.map((b) => b.s)])].sort((a, b) => a - b);
}

export interface HoldInput { tripId: string; seatNo: number; name: string; phone: string; nin?: string | null; nokName: string; nokPhone: string; nokRelationship?: string | null; channel?: string; depositOnly?: boolean }

/** Holds a seat for BOOKING_HOLD_MINUTES (default 10). The partial unique index makes two holds on one seat impossible. */
export async function holdSeat(i: HoldInput) {
  await expireHolds();
  const [t] = await db.select({ t: schema.trips, seats: schema.vehicles.seats, fare: schema.routes.fareKobo }).from(schema.trips).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(eq(schema.trips.id, i.tripId));
  if (!t || !["scheduled", "boarding"].includes(t.t.status) || t.t.manifestClosedAt) return { error: "This trip is no longer open for booking." };
  if (!Number.isInteger(i.seatNo) || i.seatNo < 1 || i.seatNo > t.seats) return { error: "Pick a seat on this vehicle." };
  const amount = t.t.fareKobo ?? t.fare;
  if (!amount || amount <= 0) return { error: "No fare set. Buy at the park." };
  const name = i.name.trim();
  if (name.length < 2) return { error: "Give the passenger's full name." };
  const phone = normalizeNgPhone(i.phone); if (!phone) return { error: "Passenger phone is not a valid Nigerian number." };
  const nok = normalizeNgPhone(i.nokPhone); if (!nok) return { error: "Next-of-kin phone is not a valid Nigerian number." };
  if (nok === phone) return { error: "Next of kin must be a different phone." };
  if (i.nokName.trim().length < 2) return { error: "Give the next of kin's name." };
  const nin = cleanNin(i.nin);
  if (i.nin?.trim() && nin.length !== 11) return { error: "NIN must be 11 digits." };
  if ((await takenSeats(i.tripId)).includes(i.seatNo)) return { error: `Seat ${i.seatNo} was just taken. Pick another.` };
  const { holdMinutes } = await getSettings();
  try {
    const deposit = i.depositOnly ? depositFor(amount) : null;
    const [b] = await db.insert(schema.bookings).values({
      tripId: i.tripId, seatNo: i.seatNo, reference: bookingRef(), nameEnc: encrypt(name), phoneEnc: encrypt(phone), phoneHash: hmac(phone, "phone"),
      ninEnc: nin ? encrypt(nin) : null, ninHash: nin ? hmac(nin, "nin") : null, nokNameEnc: encrypt(i.nokName.trim()), nokPhoneEnc: encrypt(nok), nokRelationship: i.nokRelationship?.trim() || null,
      amountKobo: amount, depositKobo: deposit, balanceDueKobo: deposit ? amount - deposit : null, status: "held", holdExpiresAt: new Date(Date.now() + holdMinutes * 60_000), channel: i.channel ?? "web",
    }).returning();
    return { ok: true as const, booking: b };
  } catch { return { error: `Seat ${i.seatNo} was just taken. Pick another.` }; }
}

export async function expireHolds() {
  const r = await db.update(schema.bookings).set({ status: "expired" }).where(and(eq(schema.bookings.status, "held"), lt(schema.bookings.holdExpiresAt, new Date()))).returning({ id: schema.bookings.id });
  return r.length;
}

export async function startPayment(reference: string, appUrl = process.env.APP_URL ?? "") {
  const missing = providerProblems();
  if (missing.length) return { error: `Payments are not configured (${missing.join(", ")}). Set them in Coolify, or use PAYMENT_PROVIDER=mock.` };
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, reference));
  if (!b || b.status !== "held" || b.holdExpiresAt < new Date()) return { error: "This seat hold has expired. Pick the seat again." };
  const p = paymentProvider();
  const phone = decrypt(b.phoneEnc);
  const r = await p.initialize({
    reference: b.reference, amountKobo: b.depositKobo ?? b.amountKobo, name: decrypt(b.nameEnc), email: `${phone}@passengers.safecorridor.ng`,
    callbackUrl: `${appUrl.replace(/\/$/, "")}/book/done?reference=${encodeURIComponent(b.reference)}`, description: `Seat ${b.seatNo}`, metadata: { bookingId: b.id, seat: b.seatNo },
  });
  return { checkoutUrl: r.checkoutUrl, provider: p.name };
}

/** Marks a booking paid and puts the passenger on the manifest. Idempotent. */
export async function confirmBooking(reference: string, amountKobo: number, provider: ProviderName) {
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, reference));
  if (!b) return { error: "Unknown booking reference." };
  if (b.status === "paid" && b.passengerId) return { ok: true as const, passengerId: b.passengerId, already: true };
  const dueNow = b.depositKobo ?? b.amountKobo;
  if (amountKobo < dueNow) return { error: `Amount paid (${amountKobo}) is less than the amount due (${dueNow}).` };
  const isDeposit = !!b.depositKobo && amountKobo < b.amountKobo;
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, b.tripId));
  // Paid after the hold expired: keep the seat if it is still free, otherwise refund.
  const clash = await db.select({ id: schema.passengers.id }).from(schema.passengers).where(and(eq(schema.passengers.tripId, b.tripId), eq(schema.passengers.seatNo, b.seatNo)));
  if (clash.length || !t || t.manifestClosedAt || !["scheduled", "boarding"].includes(t.status)) {
    await db.update(schema.bookings).set({ status: "refund_due", paidAt: new Date() }).where(eq(schema.bookings.id, b.id));
    const refund = await PROVIDERS[provider].refund?.(reference, amountKobo).catch((e: Error) => ({ ok: false, note: e.message }));
    await audit(null, "booking_refund_due", "booking", b.id, refund?.note ?? null, null);
    return { error: "The seat was no longer available; the payment is marked for refund." };
  }
  const phone = decrypt(b.phoneEnc);
  const [p] = await db.insert(schema.passengers).values({
    tripId: b.tripId, seatNo: b.seatNo, nameEnc: b.nameEnc, phoneEnc: b.phoneEnc, phoneHash: b.phoneHash, nokNameEnc: b.nokNameEnc, nokPhoneEnc: b.nokPhoneEnc,
    nokRelationship: b.nokRelationship, ninEnc: b.ninEnc, ninHash: b.ninHash, checks: phone ? { phonePresent: true } : {}, verificationLevel: 0,
    farePaidKobo: amountKobo, paymentMethod: isDeposit ? "hold" : "online", paymentRef: `${provider}:${reference}`, source: "booking", bookingId: b.id, boardingStatus: "booked",
  }).returning({ id: schema.passengers.id });
  await db.update(schema.bookings).set({
    status: isDeposit ? "deposit_paid" : "paid", paidAt: new Date(), passengerId: p.id,
    balanceDueKobo: isDeposit ? b.amountKobo - amountKobo : 0,
  }).where(eq(schema.bookings.id, b.id));
  await audit(null, "booking_paid", "booking", b.id, `${provider} ${amountKobo}`, null);
  void import("./tripJoins").then((m) => m.notifyManifestJoins(b.tripId)).catch(() => null);
  return { ok: true as const, passengerId: p.id, already: false };
}

/** Webhook entry point for all three providers. Signature first, then idempotency (reference + event), then a server-side verify. */
export async function handlePaymentWebhook(provider: ProviderName, rawBody: string, headers: Headers) {
  if (provider === "mock" && providerName() !== "mock") return { status: 404, body: { error: "Mock payments are off." } };
  const p = PROVIDERS[provider];
  if (!p.verifySignature(rawBody, headers)) return { status: 401, body: { error: "Bad signature" } };
  let ev: WebhookEvent | null = null;
  try { ev = p.parseWebhook(JSON.parse(rawBody)); } catch { /* bad JSON */ }
  if (!ev) return { status: 400, body: { error: "Unrecognised event" } };
  const [b] = await db.select({ id: schema.bookings.id }).from(schema.bookings).where(eq(schema.bookings.reference, ev.reference));
  const ins = await db.insert(schema.payments).values({ bookingId: b?.id ?? null, reference: ev.reference, provider, event: ev.event, amountKobo: ev.amountKobo, status: ev.status, raw: ev.raw as object })
    .onConflictDoNothing().returning({ id: schema.payments.id });
  if (!ins.length) return { status: 200, body: { ok: true, duplicate: true } };
  if (ev.status !== "success") return { status: 200, body: { ok: true, ignored: ev.status } };
  let amount = ev.amountKobo;
  if (provider !== "mock") {
    const v = await p.verify(ev.reference).catch(() => null);
    if (!v || v.status !== "success") return { status: 200, body: { ok: true, pending: "verify did not confirm" } };
    amount = v.amountKobo;
  }
  const r = await confirmBooking(ev.reference, amount, provider);
  return { status: 200, body: "error" in r ? { ok: false, error: r.error } : { ok: true, passengerId: r.passengerId } };
}

/** Callback page check (in case the webhook is slow): asks the provider, confirms if paid. */
export async function checkReturn(reference: string) {
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, reference));
  if (!b) return null;
  if (b.status === "held" && providerName() !== "mock") {
    const v = await paymentProvider().verify(reference).catch(() => null);
    if (v?.status === "success") await confirmBooking(reference, v.amountKobo, providerName());
  }
  const [fresh] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, reference));
  return { booking: fresh, ticketUrl: fresh.passengerId ? `/ticket/${fresh.passengerId}?t=${ticketToken(fresh.passengerId)}` : null };
}
