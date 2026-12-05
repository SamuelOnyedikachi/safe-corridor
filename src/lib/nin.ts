import { cleanName } from "./facilities";

export type NinResult = { status: "verified" | "mismatch" | "not_found" | "unavailable"; provider: string; detail?: string };
export interface NinProvider { name: string; verify(nin: string, name: string): Promise<NinResult> }

const noneProvider: NinProvider = { name: "none", verify: async () => ({ status: "unavailable", provider: "none", detail: "No NIN provider is configured (NIN_PROVIDER=none)." }) };

/** NIN_PROVIDER=mock: for tests and walkthroughs only. NINs ending in 0 are "not_found", ending in 9 "mismatch", anything else "verified". */
const mockProvider: NinProvider = {
  name: "mock",
  async verify(nin, name) {
    const n = nin.replace(/\D/g, "");
    if (n.endsWith("0")) return { status: "not_found", provider: "mock" };
    if (n.endsWith("9")) return { status: "mismatch", provider: "mock", detail: "Name did not match" };
    return { status: "verified", provider: "mock", detail: name ? "Matched (mock)" : "Verified (mock)" };
  },
};

function namesMatch(got: string, want: string) {
  const a = cleanName(got), b = cleanName(want);
  if (!b) return true;
  if (!a) return false;
  const as = new Set(a.split(" ")), bs = b.split(" ").filter(Boolean);
  const hit = bs.filter((w) => as.has(w)).length;
  return hit >= Math.min(2, bs.length) || a.includes(b) || b.includes(a);
}

const timeout = 15000;

/**
 * Prembly IdentityPass. Docs: https://docs.prembly.com
 * Env: NIN_PROVIDER=prembly, PREMBLY_API_KEY, PREMBLY_APP_ID, optional PREMBLY_BASE_URL (default https://api.prembly.com).
 */
async function premblyVerify(nin: string, name: string, env: Record<string, string | undefined>): Promise<NinResult> {
  const key = (env.PREMBLY_API_KEY ?? "").trim();
  const appId = (env.PREMBLY_APP_ID ?? "").trim();
  if (!key || !appId) return { status: "unavailable", provider: "prembly", detail: "PREMBLY_API_KEY and PREMBLY_APP_ID are required." };
  const base = (env.PREMBLY_BASE_URL ?? "https://api.prembly.com").replace(/\/$/, "");
  const r = await fetch(`${base}/identitypass/verification/vnin`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "app-id": appId },
    body: JSON.stringify({ number: nin }),
    signal: AbortSignal.timeout(timeout),
  }).catch((e: Error) => null);
  if (!r) return { status: "unavailable", provider: "prembly", detail: "Prembly request failed." };
  const j = await r.json().catch(() => ({})) as { status?: boolean; detail?: string; message?: string; data?: Record<string, unknown> & { firstname?: string; first_name?: string; lastname?: string; last_name?: string; middlename?: string; middle_name?: string } };
  if (r.status === 404 || /not found/i.test(String(j.detail ?? j.message ?? ""))) return { status: "not_found", provider: "prembly" };
  if (!r.ok || j.status === false) return { status: "unavailable", provider: "prembly", detail: "Prembly did not confirm this NIN." };
  const d = j.data ?? {};
  const full = [d.firstname ?? d.first_name, d.middlename ?? d.middle_name, d.lastname ?? d.last_name].filter(Boolean).join(" ");
  if (name && full && !namesMatch(full, name)) return { status: "mismatch", provider: "prembly", detail: "Name did not match" };
  return { status: "verified", provider: "prembly" };
}

/**
 * Dojah KYC. Docs: https://docs.dojah.io
 * Env: NIN_PROVIDER=dojah, DOJAH_API_KEY, DOJAH_APP_ID, optional DOJAH_BASE_URL (default https://api.dojah.io).
 */
async function dojahVerify(nin: string, name: string, env: Record<string, string | undefined>): Promise<NinResult> {
  const key = (env.DOJAH_API_KEY ?? "").trim();
  const appId = (env.DOJAH_APP_ID ?? "").trim();
  if (!key || !appId) return { status: "unavailable", provider: "dojah", detail: "DOJAH_API_KEY and DOJAH_APP_ID are required." };
  const base = (env.DOJAH_BASE_URL ?? "https://api.dojah.io").replace(/\/$/, "");
  const r = await fetch(`${base}/api/v1/kyc/nin?nin=${encodeURIComponent(nin)}`, {
    headers: { authorization: key, AppId: appId, "content-type": "application/json" },
    signal: AbortSignal.timeout(timeout),
  }).catch(() => null);
  if (!r) return { status: "unavailable", provider: "dojah", detail: "Dojah request failed." };
  const j = await r.json().catch(() => ({})) as { error?: string; entity?: { first_name?: string; last_name?: string; middle_name?: string } };
  if (r.status === 404 || /not found/i.test(j.error ?? "")) return { status: "not_found", provider: "dojah" };
  if (!r.ok || !j.entity) return { status: "unavailable", provider: "dojah", detail: "Dojah did not confirm this NIN." };
  const full = [j.entity.first_name, j.entity.middle_name, j.entity.last_name].filter(Boolean).join(" ");
  if (name && full && !namesMatch(full, name)) return { status: "mismatch", provider: "dojah", detail: "Name did not match" };
  return { status: "verified", provider: "dojah" };
}

export function ninProblems(env: Record<string, string | undefined> = process.env): string[] {
  const p = (env.NIN_PROVIDER ?? "none").trim().toLowerCase();
  if (p === "prembly") return ["PREMBLY_API_KEY", "PREMBLY_APP_ID"].filter((k) => !(env[k] ?? "").trim()).map((k) => `${k} is required when NIN_PROVIDER=prembly`);
  if (p === "dojah") return ["DOJAH_API_KEY", "DOJAH_APP_ID"].filter((k) => !(env[k] ?? "").trim()).map((k) => `${k} is required when NIN_PROVIDER=dojah`);
  if (p && !["none", "mock", "prembly", "dojah", ""].includes(p)) return [`Unknown NIN_PROVIDER=${p} (use none, mock, prembly or dojah)`];
  return [];
}

export function ninProvider(env: Record<string, string | undefined> = process.env): NinProvider {
  const p = (env.NIN_PROVIDER ?? "none").trim().toLowerCase();
  if (p === "mock") return mockProvider;
  if (p === "prembly") return { name: "prembly", verify: (nin, name) => premblyVerify(nin, name, env) };
  if (p === "dojah") return { name: "dojah", verify: (nin, name) => dojahVerify(nin, name, env) };
  return noneProvider;
}

export const ninProviderConfigured = (env: Record<string, string | undefined> = process.env) => ninProvider(env).name !== "none";
export const ninProviderLive = (env: Record<string, string | undefined> = process.env) => ["prembly", "dojah"].includes(ninProvider(env).name);
