import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { setAvailability } from "@/lib/rides";

const Body = z.object({ on: z.boolean(), lat: z.number().min(-90).max(90).optional(), lon: z.number().min(-180).max(180).optional(), heading: z.number().min(0).max(360).nullable().optional() });

export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  const pos = b.data.lat != null && b.data.lon != null ? { lat: b.data.lat, lon: b.data.lon, heading: b.data.heading ?? null } : null;
  const r = await setAvailability(a.v, b.data.on, pos);
  return json(r, "error" in r ? 400 : 200);
}
