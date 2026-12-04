import { aiOn, aiProviderName } from "./config";

/** Background AI jobs, run from the worker tick. Each one is gated by its feature switch; with AI_PROVIDER=off nothing runs. */
const last: Record<string, number> = {};
const due = (k: string, everyMs: number, now: number) => { if (now - (last[k] ?? 0) < everyMs) return false; last[k] = now; return true; };

export async function runAiTick(now = Date.now()) {
  if (aiProviderName() === "off") return null;
  const out: Record<string, number> = {};
  const safe = async (k: string, fn: () => Promise<number>) => { try { out[k] = await fn(); } catch (e) { console.error(`[worker] ai ${k} failed`, (e as Error).message); } };
  if (due("embed", 2 * 60_000, now) && (await aiOn("embeddings"))) await safe("embedded", async () => (await (await import("./embeddings")).syncEmbeddings(undefined, 200)).written);
  if (due("briefs", 60_000, now) && (await aiOn("agencyBrief"))) await safe("briefs", async () => (await import("./brief")).runBriefs(5));
  if (due("profiles", 30 * 60_000, now) && ((await aiOn("routeAnomaly")) || (await aiOn("eta")))) await safe("profiles", async () => (await import("./movement")).learnRouteProfiles());
  if (due("movement", 60_000, now) && (await aiOn("routeAnomaly"))) await safe("advisories", async () => { const r = await (await import("./movement")).runMovementTick(new Date(now)); return r.opened; });
  if (due("hotspots", 6 * 3_600_000, now) && (await aiOn("hotspots"))) await safe("hotspots", async () => (await import("./hotspots")).refreshHotspots());
  return Object.values(out).some(Boolean) ? out : null;
}
