import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { driverPing } from "@/lib/rides";
import { allowShared } from "@/lib/rateLimit";

const Body = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), heading: z.number().min(0).max(360).nullable().optional() });

/** Position while "Available for rides" is on (not stored as history; only the last point). */
export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`rideping:${a.v.user.id}`, 20, 60_000))) return json({ ok: true });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  await driverPing(a.v.user.id, b.data);
  return json({ ok: true });
}
