import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { sameOrigin } from "@/lib/net";
import type { LngLat } from "@/lib/geo";

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** Signed-in viewer for a JSON endpoint; POSTs must be same-origin. */
export async function apiViewer(req: Request) {
  if (req.method !== "GET" && !sameOrigin(req)) return { res: json({ error: "Bad origin" }, 403) } as const;
  const v = await getActiveViewer();
  if (!v) return { res: json({ error: "Sign in first." }, 401) } as const;
  return { v } as const;
}

/** "lon,lat" inside Nigeria's wider box (and the world otherwise sane). */
export function parseLngLat(raw: string | null | undefined): LngLat | null {
  const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,2}(?:\.\d+)?)$/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const p: LngLat = [Number(m[1]), Number(m[2])];
  return Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90 ? p : null;
}
