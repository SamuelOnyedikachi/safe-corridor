import type { PaymentProvider, PaymentStatus } from "./types";
import { checkSha512 } from "./sign";

const BASE = () => (process.env.PAYSTACK_BASE_URL ?? "https://api.paystack.co").replace(/\/$/, "");
const secret = () => process.env.PAYSTACK_SECRET_KEY ?? "";

async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(BASE() + path, { ...init, headers: { authorization: `Bearer ${secret()}`, "content-type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({})) as { status?: boolean; message?: string; data?: Record<string, unknown> };
  if (!r.ok || !j.status) throw new Error(`Paystack ${path}: HTTP ${r.status} ${j.message ?? ""}`.trim());
  return j.data ?? {};
}
const map = (s: unknown): PaymentStatus => (s === "success" ? "success" : s === "failed" || s === "abandoned" || s === "reversed" ? "failed" : "pending");

/** Paystack: amounts in kobo; webhook signed with HMAC-SHA512 of the raw body using the secret key (x-paystack-signature). */
export const paystack: PaymentProvider = {
  name: "paystack",
  async initialize(i) {
    const d = await call("/transaction/initialize", { method: "POST", body: JSON.stringify({ email: i.email, amount: i.amountKobo, reference: i.reference, callback_url: i.callbackUrl, currency: "NGN", metadata: { ...i.metadata, description: i.description } }) });
    return { checkoutUrl: String(d.authorization_url), providerReference: d.access_code ? String(d.access_code) : null };
  },
  async verify(reference) {
    const d = await call(`/transaction/verify/${encodeURIComponent(reference)}`);
    return { status: map(d.status), amountKobo: Number(d.amount ?? 0), providerReference: d.id != null ? String(d.id) : null, raw: d };
  },
  verifySignature: (raw, h) => checkSha512(secret(), raw, h.get("x-paystack-signature")),
  parseWebhook(json) {
    const j = json as { event?: string; data?: { reference?: string; amount?: number; status?: string } };
    if (!j?.event || !j.data?.reference) return null;
    return { event: j.event, reference: String(j.data.reference), amountKobo: Number(j.data.amount ?? 0), status: j.event === "charge.success" ? map(j.data.status ?? "success") : "failed", raw: json };
  },
  async refund(reference, amountKobo) {
    await call("/refund", { method: "POST", body: JSON.stringify({ transaction: reference, amount: amountKobo }) });
    return { ok: true };
  },
  async payout() { return { status: "manual", reference: null, note: "Paystack transfers/splits are not wired yet; pay the operator from the dashboard." }; },
};
