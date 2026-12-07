import { apiViewer, json } from "@/lib/apiHelpers";
import { rideSos } from "@/lib/rides";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const b = await req.json().catch(() => ({})) as { lat?: number; lon?: number };
  const pos = typeof b.lat === "number" && typeof b.lon === "number" && Math.abs(b.lat) <= 90 && Math.abs(b.lon) <= 180 ? { lat: b.lat, lon: b.lon } : null;
  const r = await rideSos(a.v.user.id, (await params).id, pos);
  return json(r, "error" in r ? 400 : 200);
}
