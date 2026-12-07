import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { ingestWifi } from "@/lib/native";

export const dynamic = "force-dynamic";

const Body = z.object({
  at: z.number().int().positive(), lat: z.number().min(-90).max(90).nullable().optional(), lon: z.number().min(-180).max(180).nullable().optional(),
  acc: z.number().min(0).max(10_000).nullable().optional(),
  aps: z.array(z.object({ bssid: z.string().max(32), rssi: z.number().min(-130).max(0).nullable().optional(), freq: z.number().min(0).max(10_000).nullable().optional(), ssid: z.string().max(64).optional() })).max(200),
});

/** One opt-in Wi-Fi scan from the Android app (at most 4 per 2 minutes). BSSIDs are hashed; SSIDs are discarded. */
export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  const r = await ingestWifi(a.v.user.id, b.data);
  return json({ ok: r.reason !== "rate", ...r }, r.reason === "rate" ? 429 : 200);
}
