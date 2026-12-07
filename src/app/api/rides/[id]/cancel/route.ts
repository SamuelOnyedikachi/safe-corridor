import { apiViewer, json } from "@/lib/apiHelpers";
import { cancelRide } from "@/lib/rides";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const r = await cancelRide(a.v, (await params).id);
  return json(r, "error" in r ? 400 : 200);
}
