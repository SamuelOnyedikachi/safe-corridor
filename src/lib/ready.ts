import { providerName, providerProblems } from "./payments";
import { ninProblems } from "./nin";

/** Missing or invalid env for the configured SMS driver. */
export function smsProblems(env: Record<string, string | undefined> = process.env): string[] {
  const driver = (env.SMS_DRIVER ?? "log").trim().toLowerCase();
  if (driver === "termii" && !(env.TERMII_API_KEY ?? "").trim()) return ["TERMII_API_KEY is required when SMS_DRIVER=termii"];
  if (driver === "termii" && !(env.TERMII_SENDER_ID ?? "").trim() && !(env.SMS_SENDER_ID ?? "").trim()) {
    return ["TERMII_SENDER_ID is required when SMS_DRIVER=termii (must be registered with Termii and the NCC)"];
  }
  return [];
}

/** Ingest is refused unless the shared secret is at least 16 characters. */
export function ingestProblems(env: Record<string, string | undefined> = process.env): string[] {
  const s = (env.INGEST_SHARED_SECRET ?? "").trim();
  if (!s) return ["INGEST_SHARED_SECRET is not set"];
  if (s.length < 16) return ["INGEST_SHARED_SECRET must be at least 16 characters"];
  return [];
}

/** Sandbox/live mismatches — warnings, not hard failures. */
export function providerWarnings(env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  const app = (env.APP_URL ?? "").trim();
  const liveApp = /^https:\/\//i.test(app) && !/localhost|127\.0\.0\.1/i.test(app);
  const p = providerName(env);
  if (p === "monnify") {
    const base = (env.MONNIFY_BASE_URL ?? "https://sandbox.monnify.com").replace(/\/$/, "");
    if (liveApp && /sandbox\.monnify\.com/i.test(base)) out.push("APP_URL looks like production but MONNIFY_BASE_URL is still the sandbox (https://api.monnify.com for live)");
    if (!liveApp && /api\.monnify\.com/i.test(base)) out.push("MONNIFY_BASE_URL is the live API; use https://sandbox.monnify.com until you are ready to take real payments");
  }
  if (p === "paystack") {
    const sk = (env.PAYSTACK_SECRET_KEY ?? "").trim();
    if (liveApp && sk.startsWith("sk_test_")) out.push("APP_URL looks like production but PAYSTACK_SECRET_KEY is a test key (use sk_live_… for live charges)");
    if (!liveApp && sk.startsWith("sk_live_")) out.push("PAYSTACK_SECRET_KEY is a live key; use sk_test_… until you are ready to take real payments");
  }
  return out;
}

export type ReadyReport = { ok: boolean; lines: string[]; problems: string[]; warnings: string[] };

/** One-line boot report for payments, SMS, NIN and tracker ingest. */
export function readiness(env: Record<string, string | undefined> = process.env): ReadyReport {
  const problems = [...providerProblems(env), ...smsProblems(env), ...ninProblems(env), ...ingestProblems(env)];
  const warnings = providerWarnings(env);
  const p = providerName(env);
  const sms = (env.SMS_DRIVER ?? "log").trim().toLowerCase() || "log";
  const nin = (env.NIN_PROVIDER ?? "none").trim().toLowerCase() || "none";
  const lines = [
    `payments=${p}${providerProblems(env).length ? ` (missing ${providerProblems(env).join(", ")})` : ""}`,
    `sms=${sms}${smsProblems(env).length ? ` (missing ${smsProblems(env).join(", ")})` : ""}`,
    `nin=${nin}${ninProblems(env).length ? ` (missing ${ninProblems(env).join(", ")})` : ""}`,
    `ingest=${ingestProblems(env).length ? ingestProblems(env).join(", ") : "ready"}`,
    ...warnings.map((w) => `warning: ${w}`),
  ];
  return { ok: problems.length === 0, lines, problems, warnings };
}

export function logReadiness(scope: string, env: Record<string, string | undefined> = process.env) {
  const r = readiness(env);
  console.log(`[${scope}] ${r.lines.join("; ")}`);
  return r;
}
