import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import type { Viewer } from "./auth";
import { isClerkFor, isOperator } from "./permissions";

/** Default online deposit is 20% of the fare (the rest is paid at the park). */
export const HOLD_DEPOSIT_BPS = 2000;
export function depositFor(fareKobo: number, bps = HOLD_DEPOSIT_BPS) {
  return Math.max(100, Math.round((fareKobo * bps) / 10_000));
}

export async function expectedCashKobo(tripId: string): Promise<{ expected: number; online: number; holdBalance: number; cash: number; unpaid: number }> {
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, tripId));
  let online = 0, cash = 0, holdBalance = 0, unpaid = 0;
  for (const p of pax) {
    if (p.boardingStatus === "no_show") continue;
    const fare = p.farePaidKobo ?? 0;
    if (p.paymentMethod === "online") online += fare;
    else if (p.paymentMethod === "hold") {
      online += fare;
      const [b] = p.bookingId ? await db.select().from(schema.bookings).where(eq(schema.bookings.id, p.bookingId)) : [];
      holdBalance += b?.balanceDueKobo ?? 0;
    } else if (p.paymentMethod === "cash") cash += fare;
    else unpaid += fare;
  }
  return { expected: cash + holdBalance + unpaid, online, holdBalance, cash, unpaid };
}

export async function closeCashDesk(v: Viewer, tripId: string, countedKobo: number, notes?: string | null, ip?: string | null) {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  if (!(isClerkFor(v, t.tenantId) || isOperator(v, t.tenantId))) return { error: "Only this operator's park desk can close cash." };
  if (countedKobo < 0 || countedKobo > 50_000_000) return { error: "Enter the cash counted at the desk, in naira kobo." };
  const exp = await expectedCashKobo(tripId);
  const variance = countedKobo - exp.expected;
  const [row] = await db.insert(schema.cashDeskCloses).values({
    tripId, tenantId: t.tenantId, closedBy: v.user.id, expectedCashKobo: exp.expected, countedKobo, varianceKobo: variance, notes: notes?.trim().slice(0, 300) || null,
  }).returning({ id: schema.cashDeskCloses.id });
  await audit(v.user.id, "cash_desk_close", "trip", tripId, `expected=${exp.expected} counted=${countedKobo} variance=${variance}`, ip ?? null);
  return { ok: true as const, id: row.id, expected: exp.expected, counted: countedKobo, variance };
}

export async function recordBalancePayment(v: Viewer, passengerId: string, amountKobo: number, method: "cash" | "pos", ip?: string | null) {
  const [p] = await db.select().from(schema.passengers).where(eq(schema.passengers.id, passengerId));
  if (!p) return { error: "Passenger not found." };
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, p.tripId));
  if (!t || !(isClerkFor(v, t.tenantId) || isOperator(v, t.tenantId))) return { error: "Not allowed for this trip." };
  if (amountKobo <= 0) return { error: "Enter the amount collected." };
  if (p.bookingId) {
    const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, p.bookingId));
    if (b?.balanceDueKobo && b.balanceDueKobo > 0) {
      const due = b.balanceDueKobo;
      if (amountKobo < due) return { error: `Balance due is N${(due / 100).toLocaleString("en-NG")}.` };
      await db.update(schema.bookings).set({ status: "paid", balanceDueKobo: 0, balancePaidAt: new Date(), balanceMethod: method }).where(eq(schema.bookings.id, b.id));
      await db.update(schema.passengers).set({ farePaidKobo: (p.farePaidKobo ?? 0) + due, paymentMethod: "online+park" }).where(eq(schema.passengers.id, p.id));
      await audit(v.user.id, "balance_collected", "passenger", p.id, `${method} ${due}`, ip ?? null);
      return { ok: "Balance collected." };
    }
  }
  await db.update(schema.passengers).set({ paymentMethod: method, farePaidKobo: amountKobo, paymentRef: p.paymentRef }).where(eq(schema.passengers.id, p.id));
  await audit(v.user.id, "cash_collected", "passenger", p.id, `${method} ${amountKobo}`, ip ?? null);
  return { ok: "Payment recorded." };
}

/** Operator summary: sealed-manifest cash that was never closed at the desk, plus desk variance. */
export async function unrecordedCashSummary(tenantId: string, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000);
  const trips = await db.select({ id: schema.trips.id }).from(schema.trips)
    .where(and(
      eq(schema.trips.tenantId, tenantId),
      inArray(schema.trips.status, ["departed", "arrived"]),
      isNotNull(schema.trips.departedAt),
      gt(schema.trips.departedAt, since),
    ));
  let expected = 0, closed = 0, variance = 0, missingCloses = 0;
  for (const t of trips) {
    const exp = await expectedCashKobo(t.id);
    expected += exp.expected;
    const [c] = await db.select().from(schema.cashDeskCloses).where(eq(schema.cashDeskCloses.tripId, t.id)).orderBy(desc(schema.cashDeskCloses.closedAt)).limit(1);
    if (!c) { missingCloses++; }
    else { closed += c.countedKobo ?? 0; variance += c.varianceKobo ?? 0; }
  }
  const unrecorded = Math.max(0, expected - closed);
  return { trips: trips.length, expected, closed, variance, missingCloses, unrecorded, days };
}

/** Same as unrecordedCashSummary, but never throws — the finance page must stay up. */
export async function unrecordedCashSummarySafe(tenantId: string, days = 30) {
  try {
    return { ...await unrecordedCashSummary(tenantId, days), error: null as string | null };
  } catch (e) {
    console.error("[finance] unrecorded cash", e);
    return { trips: 0, expected: 0, closed: 0, variance: 0, missingCloses: 0, unrecorded: 0, days, error: "Unrecorded cash could not be loaded." };
  }
}
