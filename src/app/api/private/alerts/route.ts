import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { hmac } from "@/lib/crypto";
import { getPassengerSession } from "@/lib/directory";
import { sameOrigin } from "@/lib/net";
import { allowShared } from "@/lib/rateLimit";
import { ackTravellerAlert, openTravellerAlerts } from "@/lib/geofence";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/** The signed-in traveller's phone hash, and whether this private trip is theirs. */
async function own(tripId: unknown): Promise<string | null> {
  if (typeof tripId !== "string" || !UUID.test(tripId)) return null;
  const v = await getActiveViewer();
  const phoneHash = v?.user.phone ? hmac(v.user.phone, "phone") : v ? null : (await getPassengerSession())?.phoneHash ?? null;
  if (!phoneHash) return null;
  const [row] = await db.select({ id: schema.privateTrips.tripId }).from(schema.privateTrips).where(and(eq(schema.privateTrips.tripId, tripId), eq(schema.privateTrips.phoneHash, phoneHash)));
  return row ? phoneHash : null;
}

/** Zone warnings waiting for the traveller's Acknowledge (own trip only). */
export async function GET(req: Request) {
  const tripId = new URL(req.url).searchParams.get("tripId");
  const ph = await own(tripId);
  if (!ph) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  if (!(await allowShared(`palerts:${ph}`, 30, 60_000))) return NextResponse.json({ ok: false, error: "Slow down" }, { status: 429 });
  const alerts = await openTravellerAlerts(tripId!);
  return NextResponse.json({ ok: true, alerts: alerts.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })) });
}

/** Acknowledge one warning. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const body = await req.json().catch(() => null) as { tripId?: unknown; id?: unknown } | null;
  const ph = await own(body?.tripId);
  if (!ph || typeof body?.id !== "string" || !UUID.test(body.id)) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const ok = await ackTravellerAlert(body.tripId as string, body.id);
  return NextResponse.json({ ok });
}
