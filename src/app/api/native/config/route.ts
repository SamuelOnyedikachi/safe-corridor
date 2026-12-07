import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { nativeConfig } from "@/lib/native";

export const dynamic = "force-dynamic";

const Body = z.object({ installId: z.string().min(8).max(64).regex(/^[\w-]+$/), platform: z.enum(["android", "ios"]), appVersion: z.string().max(32).nullable().optional(), model: z.string().max(64).nullable().optional() });

/** Called by the app on start and every few minutes: registers the phone and returns which background features are on. */
export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  return json(await nativeConfig(a.v.user.id, b.data));
}
