import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { allowShared } from "@/lib/rateLimit";
import { ingestBle } from "@/lib/native";

export const dynamic = "force-dynamic";

const Body = z.object({
  at: z.number().int().positive(), lat: z.number().min(-90).max(90).nullable().optional(), lon: z.number().min(-180).max(180).nullable().optional(),
  seen: z.array(z.object({ token: z.string().max(32), rssi: z.number().min(-130).max(20).nullable().optional() })).max(200),
});

/** Safe Corridor phones seen nearby over Bluetooth (by their rotating IDs). */
export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  if (!(await allowShared(`ble:${a.v.user.id}`, 6, 60_000))) return json({ error: "Slow down" }, 429);
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  return json({ ok: true, ...(await ingestBle(a.v.user.id, b.data)) });
}
