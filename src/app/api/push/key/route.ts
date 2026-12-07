import { json } from "@/lib/apiHelpers";
import { vapidPublicKey } from "@/lib/webpush";

export const dynamic = "force-dynamic";

export async function GET() {
  try { return json({ key: await vapidPublicKey() }); } catch { return json({ key: null }, 503); }
}
