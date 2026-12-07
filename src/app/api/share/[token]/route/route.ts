import { NextResponse } from "next/server";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { familyLiveView } from "@/lib/familyLinks";
import { haversineM, type LngLat } from "@/lib/geo";
import { routeEta } from "@/lib/routing";
import { etaLabel } from "@/lib/movement/detect";

export const dynamic = "force-dynamic";

/** How far a family member is from the traveller is only worth routing when they are this close to them or the arrival. */
export const NEAR_M = 30_000;

/**
 * Route from the family member (their own position, sent by their browser and never stored) to the traveller,
 * or to the arrival point when the traveller has no fix yet. Walking when close, driving when farther.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!allow(`share-route:${await clientIp()}`, 60, 10 * 60_000)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,2}(?:\.\d+)?)$/.exec(new URL(req.url).searchParams.get("from") ?? "");
  if (!m) return NextResponse.json({ error: "Bad position." }, { status: 400 });
  const from: LngLat = [Number(m[1]), Number(m[2])];
  if (Math.abs(from[0]) > 180 || Math.abs(from[1]) > 90) return NextResponse.json({ error: "Bad position." }, { status: 400 });
  const s = await familyLiveView(token);
  if (!s) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (s.status === "cancelled") return NextResponse.json({ near: false });
  const traveller: LngLat | null = s.lon != null && s.lat != null ? [s.lon, s.lat] : null;
  const dest: LngLat | null = s.path.length ? s.path[s.path.length - 1] : null;
  const dT = traveller ? haversineM(from, traveller) : Infinity, dD = dest ? haversineM(from, dest) : Infinity;
  if (Math.min(dT, dD) > NEAR_M) return NextResponse.json({ near: false }, { headers: { "Cache-Control": "no-store" } });
  const to = traveller ?? dest!;
  const eta = await routeEta(from, to);
  const straight = haversineM(from, to);
  return NextResponse.json({
    near: true, target: traveller ? "traveller" : "arrival", mode: eta.mode, minutes: Math.round(eta.minutes * 10) / 10,
    distanceM: eta.distanceM, path: eta.path, label: etaLabel(eta.minutes, straight, s.first), source: eta.source,
  }, { headers: { "Cache-Control": "no-store" } });
}
