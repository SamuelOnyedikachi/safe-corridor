import { handlePaymentWebhook } from "@/lib/bookings";

export const dynamic = "force-dynamic";

/** paystack webhook: the raw body is read once so the HMAC-SHA512 signature is checked over the exact bytes sent. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 200_000) return Response.json({ error: "Too large" }, { status: 413 });
  const r = await handlePaymentWebhook("paystack", raw, req.headers);
  return Response.json(r.body, { status: r.status });
}
