import { z } from "zod";
import { apiViewer, json } from "@/lib/apiHelpers";
import { cancelRide, driverStep } from "@/lib/rides";

const Body = z.object({ step: z.enum(["arrived", "in_progress", "completed", "cancel"]) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return json({ error: "Invalid body" }, 400);
  const id = (await params).id;
  const r = b.data.step === "cancel" ? await cancelRide(a.v, id, "driver") : await driverStep(a.v.user.id, id, b.data.step);
  return json(r, "error" in r ? 409 : 200);
}
