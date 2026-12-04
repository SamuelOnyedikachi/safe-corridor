import { NextResponse, type NextRequest } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isStaff } from "@/lib/permissions";
import { nearestLandmarksTo, parseKinds, searchLandmarks } from "@/lib/landmarkSearch";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";

const point = (s: string | null): LngLat | null => {
  const m = String(s ?? "").split(",").map(Number);
  return m.length === 2 && m.every(Number.isFinite) && Math.abs(m[0]!) <= 180 && Math.abs(m[1]!) <= 90 ? [m[0]!, m[1]!] : null;
};

/** Nearest landmarks to a point (?near=lon,lat) or autosuggest (?q=), optionally by kind (?kinds=police,hospital). Staff only. */
export async function GET(req: NextRequest) {
  if (!isStaff(await getActiveViewer())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const kinds = parseKinds(sp.get("kinds"));
  const near = point(sp.get("near"));
  const q = (sp.get("q") ?? "").trim();
  if (q) return NextResponse.json({ results: await searchLandmarks(q, { kinds, near, limit: Number(sp.get("limit")) || 8 }) });
  if (!near) return NextResponse.json({ error: "Give near=lon,lat or q." }, { status: 400 });
  return NextResponse.json({ results: await nearestLandmarksTo(near, { kinds, limit: Number(sp.get("limit")) || 12, maxKm: Number(sp.get("km")) || 100 }) });
}
