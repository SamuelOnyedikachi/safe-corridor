export type PaymentStatus = "success" | "failed" | "pending";
export interface InitInput { reference: string; amountKobo: number; email: string; name: string; callbackUrl: string; description: string; metadata?: Record<string, unknown> }
export interface InitResult { checkoutUrl: string; providerReference?: string | null }
export interface VerifyResult { status: PaymentStatus; amountKobo: number; providerReference?: string | null; raw?: unknown }
export interface WebhookEvent { reference: string; status: PaymentStatus; amountKobo: number; event: string; raw: unknown }
export interface PayoutResult { status: "paid" | "manual" | "failed"; reference: string | null; note?: string }

/** One interface for Paystack, Monnify and the local mock. Amounts are always kobo here; providers that use naira convert inside. */
export interface PaymentProvider {
  name: "paystack" | "monnify" | "mock";
  initialize(i: InitInput): Promise<InitResult>;
  verify(reference: string): Promise<VerifyResult>;
  /** Checks the webhook signature against the raw request body. */
  verifySignature(rawBody: string, headers: Headers): boolean;
  parseWebhook(json: unknown): WebhookEvent | null;
  refund?(reference: string, amountKobo: number): Promise<{ ok: boolean; note?: string }>;
  /** Operator payout / split. Stubbed for the real providers (wire their transfer or split API before going live). */
  payout(p: { tenantId: string; amountKobo: number; reference: string }): Promise<PayoutResult>;
}
