import { randomBytes } from "crypto";
import { hmac } from "@/lib/crypto";
import type { PaymentProvider } from "./types";
import { checkSha512, hmacSha512 } from "./sign";

/** Mock mode: Paystack-shaped events signed with a key derived from DATA_ENCRYPTION_KEY, completed on a local /pay/mock page. Nothing leaves the server. */
export const mockSecret = () => hmac("mock-payments", "payments");
export function mockEvent(reference: string, amountKobo: number, ok = true) {
  const body = JSON.stringify({ event: ok ? "charge.success" : "charge.failed", data: { reference, amount: amountKobo, status: ok ? "success" : "failed", currency: "NGN", channel: "mock", paid_at: new Date().toISOString() } });
  return { body, signature: hmacSha512(mockSecret(), body) };
}
const paid = new Map<string, number>();
export const markMockPaid = (reference: string, amountKobo: number) => paid.set(reference, amountKobo);

export const mock: PaymentProvider = {
  name: "mock",
  async initialize(i) { return { checkoutUrl: `/pay/mock/${encodeURIComponent(i.reference)}`, providerReference: "MOCK-" + randomBytes(4).toString("hex") }; },
  async verify(reference) { const a = paid.get(reference); return a != null ? { status: "success", amountKobo: a } : { status: "pending", amountKobo: 0 }; },
  verifySignature: (raw, h) => checkSha512(mockSecret(), raw, h.get("x-paystack-signature")),
  parseWebhook(json) {
    const j = json as { event?: string; data?: { reference?: string; amount?: number; status?: string } };
    if (!j?.event || !j.data?.reference) return null;
    return { event: j.event, reference: String(j.data.reference), amountKobo: Number(j.data.amount ?? 0), status: j.event === "charge.success" ? "success" : "failed", raw: json };
  },
  async refund() { return { ok: true, note: "mock refund" }; },
  async payout(p) { return { status: "paid", reference: `MOCKPAY-${p.reference}` }; },
};
