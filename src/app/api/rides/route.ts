import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { requestRide } from "@/lib/rides";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const LL = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const Body = z.object({ pickup: LL, pickupLabel: z.string().max(120), drop: LL, dropLabel: z.string().max(120), payment: z.enum(["cash", "transfer"]), driverUserId: z.string().uuid().nullable().optional() });

export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`ridereq:${a.v.user.id}`, 6, 10 * 60_000))) return json({ error: "Too many requests. Try again in a few minutes." }, 429);
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Check pickup and destination." }, 400);
  const r = await requestRide(a.v.user.id, b.data);
  return "error" in r ? json(r, 400) : json(r);
}
