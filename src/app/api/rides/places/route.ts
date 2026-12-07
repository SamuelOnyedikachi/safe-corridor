import { apiViewer, json, parseLngLat } from "@/lib/apiHelpers";
import { searchLandmarks } from "@/lib/landmarkSearch";
import { search } from "@/lib/map/company";
import { TOWNS } from "@/lib/towns";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/** Destination search for Get a ride: company map search, approved landmarks, then towns. */
export async function GET(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`places:${a.v.user.id}`, 60, 60_000))) return json({ results: [] }, 429);
  const u = new URL(req.url), q = (u.searchParams.get("q") ?? "").trim().slice(0, 80), near = parseLngLat(u.searchParams.get("near"));
  if (q.length < 2) return json({ results: [] });
  const out: { name: string; detail: string; lon: number; lat: number }[] = [];
  try { for (const r of (await search(q)).slice(0, 6)) out.push({ name: r.name, detail: r.type, lon: r.lon, lat: r.lat }); } catch { /* company map optional */ }
  try { for (const l of await searchLandmarks(q, { near, limit: 6 })) out.push({ name: l.name, detail: [l.kindLabel, l.lga].filter(Boolean).join(" · "), lon: l.at[0], lat: l.at[1] }); } catch { /* */ }
  for (const t of TOWNS.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).slice(0, 4)) out.push({ name: t.name, detail: t.state, lon: t.at[0], lat: t.at[1] });
  const seen = new Set<string>();
  return json({ results: out.filter((r) => { const k = r.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 10) });
}
