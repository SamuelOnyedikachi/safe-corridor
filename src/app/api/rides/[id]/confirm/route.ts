import { apiViewer, json } from "@/lib/apiHelpers";
import { confirmArrival } from "@/lib/rides";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = await req.json().catch(() => ({})) as { rating?: number };
  const r = await confirmArrival(a.v.user.id, (await params).id, typeof b.rating === "number" ? b.rating : null);
  return json(r, "error" in r ? 400 : 200);
}
