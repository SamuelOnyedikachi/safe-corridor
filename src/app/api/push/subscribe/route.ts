import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { saveSubscription } from "@/lib/webpush";

const Body = z.object({ endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://")), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });

export async function POST(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid subscription" }, 400);
  await saveSubscription(a.v.user.id, b.data);
  return json({ ok: true });
}
