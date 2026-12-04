"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { holdSeat, startPayment, handlePaymentWebhook } from "@/lib/bookings";
import { allowShared } from "@/lib/rateLimit";
import { pickClientIp } from "@/lib/net";
import { mockEvent, markMockPaid } from "@/lib/payments/mock";
import { providerName } from "@/lib/payments";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";

async function ip() { const h = await headers(); return pickClientIp(h.get("x-forwarded-for"), h.get("x-real-ip")) ?? "unknown"; }

export async function holdAndPay(tripId: string, _: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  if (!(await allowShared(`book:${await ip()}`, 12, 15 * 60_000))) return { error: "Too many bookings from this connection. Try again in a few minutes." };
  if (fd.get("consent") !== "on") return { error: "Tick the consent box: the operator and Safe Corridor need these details for your safety on this trip." };
  const r = await holdSeat({
    tripId, seatNo: Number(fd.get("seat")), name: String(fd.get("name") ?? ""), phone: String(fd.get("phone") ?? ""), nin: String(fd.get("nin") ?? ""),
    nokName: String(fd.get("nokName") ?? ""), nokPhone: String(fd.get("nokPhone") ?? ""), nokRelationship: String(fd.get("nokRelationship") ?? ""), channel: "web",
  });
  if ("error" in r) return { error: r.error };
  const h = await headers();
  const origin = process.env.APP_URL || `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const p = await startPayment(r.booking.reference, origin);
  if ("error" in p) return { error: p.error };
  redirect(p.checkoutUrl);
}

/** Mock checkout: signs a Paystack-shaped event with the mock key and sends it through the same webhook handler. */
export async function mockPay(reference: string, ok: boolean) {
  if (providerName() !== "mock") throw new Error("Mock payments are off.");
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, reference));
  if (!b) throw new Error("Unknown booking.");
  const ev = mockEvent(reference, b.amountKobo, ok);
  if (ok) markMockPaid(reference, b.amountKobo);
  await handlePaymentWebhook("mock", ev.body, new Headers({ "x-paystack-signature": ev.signature }));
  redirect(`/book/done?reference=${encodeURIComponent(reference)}${ok ? "" : "&declined=1"}`);
}
