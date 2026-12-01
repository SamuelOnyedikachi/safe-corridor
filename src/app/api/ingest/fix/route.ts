import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { safeEqual } from "@/lib/crypto";
import { processFix } from "@/lib/ingest";

const Fix = z.object({ at: z.coerce.date().optional(), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), speed: z.number().optional(), heading: z.number().optional(), event: z.string().max(40).optional() });
const Body = z.object({ device: z.string().min(3).max(64), fixes: z.array(Fix).min(1).max(500) });

/**
 * Tracker gateway endpoint (Traccar/flespi forwarder or our own decoder posts here).
 * Auth: X-Ingest-Secret header = INGEST_SHARED_SECRET. Backlog batches are accepted; old fixes are stored as late.
 */
export async function POST(req: Request) {
  const secret = process.env.INGEST_SHARED_SECRET ?? "";
  if (!secret || !safeEqual(req.headers.get("x-ingest-secret") ?? "", secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body", issues: parsed.error.issues.slice(0, 3) }, { status: 400 });
  const [dev] = await db.select().from(schema.devices).where(eq(schema.devices.identifier, parsed.data.device));
  if (!dev) return NextResponse.json({ error: "Unknown device" }, { status: 404 });
  const fixes = [...parsed.data.fixes].sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  const raised: string[] = [];
  for (const f of fixes) {
    const r = await processFix(dev.vehicleId, { at: f.at ?? new Date(), lat: f.lat, lon: f.lon, speedKph: f.speed ?? null, heading: f.heading ?? null, event: f.event ?? null }, "tracker");
    raised.push(...r.raised);
  }
  await db.update(schema.devices).set({ lastSeenAt: new Date() }).where(eq(schema.devices.id, dev.id));
  return NextResponse.json({ ok: true, stored: fixes.length, raised });
}
