import { apiViewer, json } from "@/lib/apiHelpers";
import { acceptRide } from "@/lib/rides";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const r = await acceptRide(a.v, (await params).id);
  return json(r, "error" in r ? 409 : 200);
}
