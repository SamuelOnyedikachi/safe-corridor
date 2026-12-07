import { apiViewer, json } from "@/lib/apiHelpers";
import { myJoinOffers } from "@/lib/tripJoins";

export const dynamic = "force-dynamic";

/** Trips whose manifest has my phone, with my join state (offered, pending, on board). */
export async function GET(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  return json({ offers: await myJoinOffers(a.v.user.id) });
}
