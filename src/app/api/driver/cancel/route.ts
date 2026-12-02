import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { driverContext } from "@/lib/driver";
import { sameOrigin } from "@/lib/net";
import { allow } from "@/lib/rateLimit";
import { verifyPassword } from "@/lib/auth";
import { appendEvent, raiseIncident } from "@/lib/incidents";

const Body = z.object({ pin: z.string().regex(/^\d{4,6}$/) });

/**
 * "Cancel alarm" screen. The real cancel PIN stands the alarm down to "driver says false alarm" (control still reviews).
 * The duress PIN looks identical on screen, but silently raises a high-severity duress incident.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const ctx = await driverContext();
  if (!ctx?.trip || !ctx.driver) return NextResponse.json({ error: "No active trip" }, { status: 400 });
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Enter your PIN" }, { status: 400 });
  const t = ctx.trip;
  if (ctx.driver.duressPinHash && (await verifyPassword(ctx.driver.duressPinHash, b.data.pin))) {
    await raiseIncident({ tripId: t.id, vehicleId: t.vehicleId, tenantId: t.tenantId, trigger: "duress", lat: t.lastLat, lon: t.lastLon, actorUserId: ctx.v.user.id, silent: true, data: { source: "duress_pin" } });
    return NextResponse.json({ ok: true, message: "Alarm cancelled" });
  }
  // Duress is always checked first and never limited, so a coerced driver can always raise it.
  if (!allow(`cancel-pin:${ctx.v.user.id}`, 5, 10 * 60_000)) return NextResponse.json({ error: "Too many tries. Wait 10 minutes." }, { status: 429 });
  if (ctx.driver.cancelPinHash && (await verifyPassword(ctx.driver.cancelPinHash, b.data.pin))) {
    const open = await db.select().from(schema.incidents).where(and(eq(schema.incidents.tripId, t.id), eq(schema.incidents.trigger, "panic"), inArray(schema.incidents.status, ["open", "acknowledged"])));
    for (const i of open) await appendEvent(i.id, "driver_cancel", ctx.v.user.id, "Driver cancelled with PIN. Control must still confirm by call before closing.");
    return NextResponse.json({ ok: true, message: "Alarm cancelled" });
  }
  return NextResponse.json({ error: "Wrong PIN" }, { status: 400 });
}
