import { apiViewer, json } from "@/lib/apiHelpers";
import { riderView } from "@/lib/rides";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Not found." }, 404);
  const r = await riderView(a.v.user.id, id);
  return r ? json(r) : json({ error: "Not found." }, 404);
}
