import { apiViewer, json } from "@/lib/apiHelpers";
import { bleTokens } from "@/lib/native";

export const dynamic = "force-dynamic";

/** Rotating Bluetooth IDs for this phone to advertise (this 15-minute window and the next). Empty when nearby phones is off. */
export async function GET(req: Request) {
  const a = await apiViewer(req); if ("res" in a) return a.res;
  return json({ tokens: await bleTokens(a.v.user.id) });
}
