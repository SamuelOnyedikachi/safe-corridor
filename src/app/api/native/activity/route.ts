import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { allowShared } from "@/lib/rateLimit";
import { ingestActivity } from "@/lib/native";

export const dynamic = "force-dynamic";

const Body = z.object({ events: z.array(z.object({ at: z.number().int().positive(), activity: z.string().max(20), entering: z.boolean().optional() })).min(1).max(50) });

/** Activity Recognition transitions (in a vehicle, walking, still…) from the app. Needs the motion switch. */
export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`act:${a.v.user.id}`, 20, 60_000))) return json({ error: "Slow down" }, 429);
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  return json({ ok: true, ...(await ingestActivity(a.v.user.id, b.data.events)) });
}
