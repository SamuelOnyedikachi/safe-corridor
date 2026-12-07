import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { json } from "@/lib/apiHelpers";
import { currentOffer } from "@/lib/rides";

export const dynamic = "force-dynamic";

/** What a push was about, for the service worker's notification (a ring for a ride offer). */
export async function GET() {
  const v = await getActiveViewer();
  if (!v) return json({ title: "Safe Corridor", body: "Open the app to see what's new.", url: "/" });
  const offer = await currentOffer(v.user.id).catch(() => null);
  if (offer) return json({ title: "New ride request", body: `${offer.pickup} → ${offer.drop}. Tap to accept.`, url: "/app/driver", tag: "sc-ride", ring: true });
  const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, v.user.id)).orderBy(desc(schema.notifications.createdAt)).limit(1);
  return json(n ? { title: n.title, body: n.body, url: n.href ?? "/", tag: `sc-${n.kind}`, ring: n.kind === "lost_item" } : { title: "Safe Corridor", body: "Open the app to see what's new.", url: "/" });
}
