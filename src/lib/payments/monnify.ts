import type { PaymentProvider, PaymentStatus } from "./types";
import { checkSha512 } from "./sign";

const BASE = () => (process.env.MONNIFY_BASE_URL ?? "https://sandbox.monnify.com").replace(/\/$/, "");
const apiKey = () => process.env.MONNIFY_API_KEY ?? "";
const secretKey = () => process.env.MONNIFY_SECRET_KEY ?? "";
let token: { value: string; until: number } | null = null;

/** Basic-auth login (apiKey:secretKey) for a bearer token, cached until shortly before it expires. */
async function bearer() {
  if (token && token.until > Date.now()) return token.value;
  const r = await fetch(`${BASE()}/api/v1/auth/login`, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${apiKey()}:${secretKey()}`).toString("base64")}` }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({})) as { requestSuccessful?: boolean; responseMessage?: string; responseBody?: { accessToken?: string; expiresIn?: number } };
  if (!r.ok || !j.requestSuccessful || !j.responseBody?.accessToken) throw new Error(`Monnify login: HTTP ${r.status} ${j.responseMessage ?? ""}`.trim());
  token = { value: j.responseBody.accessToken, until: Date.now() + Math.max(60, (j.responseBody.expiresIn ?? 3000) - 120) * 1000 };
  return token.value;
}
async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(BASE() + path, { ...init, headers: { authorization: `Bearer ${await bearer()}`, "content-type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({})) as { requestSuccessful?: boolean; responseMessage?: string; responseBody?: Record<string, unknown> };
  if (!r.ok || !j.requestSuccessful) throw new Error(`Monnify ${path}: HTTP ${r.status} ${j.responseMessage ?? ""}`.trim());
  return j.responseBody ?? {};
}
const map = (s: unknown): PaymentStatus => (s === "PAID" || s === "OVERPAID" ? "success" : s === "FAILED" || s === "EXPIRED" || s === "CANCELLED" || s === "REVERSED" ? "failed" : "pending");
const toKobo = (naira: unknown) => Math.round(Number(naira ?? 0) * 100);

/** Monnify: amounts in naira on the wire (converted to kobo here); webhook signed with HMAC-SHA512 of the raw body using the secret key (monnify-signature). */
export const monnify: PaymentProvider = {
  name: "monnify",
  async initialize(i) {
    const d = await call("/api/v1/merchant/transactions/init-transaction", { method: "POST", body: JSON.stringify({
      amount: i.amountKobo / 100, customerName: i.name, customerEmail: i.email, paymentReference: i.reference, paymentDescription: i.description,
      currencyCode: "NGN", contractCode: process.env.MONNIFY_CONTRACT_CODE ?? "", redirectUrl: i.callbackUrl, paymentMethods: ["CARD", "ACCOUNT_TRANSFER", "USSD"], metaData: i.metadata ?? {},
    }) });
    return { checkoutUrl: String(d.checkoutUrl), providerReference: d.transactionReference ? String(d.transactionReference) : null };
  },
  async verify(reference) {
    const d = await call(`/api/v2/merchant/transactions/query?paymentReference=${encodeURIComponent(reference)}`);
    return { status: map(d.paymentStatus), amountKobo: toKobo(d.amountPaid ?? d.amount), providerReference: d.transactionReference ? String(d.transactionReference) : null, raw: d };
  },
  verifySignature: (raw, h) => checkSha512(secretKey(), raw, h.get("monnify-signature")),
  parseWebhook(json) {
    const j = json as { eventType?: string; eventData?: { paymentReference?: string; amountPaid?: number | string; paymentStatus?: string } };
    if (!j?.eventType || !j.eventData?.paymentReference) return null;
    return { event: j.eventType, reference: String(j.eventData.paymentReference), amountKobo: toKobo(j.eventData.amountPaid), status: j.eventType === "SUCCESSFUL_TRANSACTION" ? map(j.eventData.paymentStatus ?? "PAID") : "failed", raw: json };
  },
  async payout() { return { status: "manual", reference: null, note: "Monnify disbursements/split are not wired yet; pay the operator from the Monnify dashboard." }; },
};
