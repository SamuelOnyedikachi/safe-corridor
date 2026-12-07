import { apiViewer, json } from "@/lib/apiHelpers";
import { declineRide } from "@/lib/rides";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  return json(await declineRide(a.v.user.id, (await params).id));
}
