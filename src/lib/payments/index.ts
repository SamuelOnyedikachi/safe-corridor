import { paystack } from "./paystack";
import { monnify } from "./monnify";
import { mock } from "./mock";
import type { PaymentProvider } from "./types";
export type { PaymentProvider } from "./types";

export type ProviderName = "paystack" | "monnify" | "mock";
export const PROVIDERS: Record<ProviderName, PaymentProvider> = { paystack, monnify, mock };

/** PAYMENT_PROVIDER=paystack|monnify|mock (default mock). */
export function providerName(env: Record<string, string | undefined> = process.env): ProviderName {
  const p = (env.PAYMENT_PROVIDER ?? "mock").trim().toLowerCase();
  return p === "paystack" || p === "monnify" ? p : "mock";
}
export const paymentProvider = (env?: Record<string, string | undefined>) => PROVIDERS[providerName(env)];

/** Missing keys for the chosen provider (shown on the finance page and logged at boot). */
export function providerProblems(env: Record<string, string | undefined> = process.env): string[] {
  const p = providerName(env);
  const need = p === "paystack" ? ["PAYSTACK_SECRET_KEY", "PAYSTACK_PUBLIC_KEY"] : p === "monnify" ? ["MONNIFY_API_KEY", "MONNIFY_SECRET_KEY", "MONNIFY_CONTRACT_CODE"] : [];
  return need.filter((k) => !(env[k] ?? "").trim());
}
