import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { createFieldReport } from "@/lib/ai/triage";
import { ownTripStatuses } from "@/lib/ai/assistant";
import { driverContext } from "@/lib/driver";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * "Report a problem" from the driver app or the passenger app (typed, dictated or from the assistant). It lands in the control
 * room's report queue with an AI type and severity suggestion; staff decide whether it becomes an incident. For danger to life
 * the apps keep pointing people to SOS / 112, which is not affected by AI.
 */
export async function POST(req: Request) {
  const r = await aiRequest(req, "triage");
  if ("res" in r) return r.res;
  const { c, body } = r;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length < 5) return jsonError("Write a few words about the problem.");
  if (!(await allowShared(`ai-report:${c.actor.key}`, 10, 3_600_000))) return jsonError("Too many reports in an hour. Call 112 in an emergency.", 429);
  const via = body.via === "voice" ? "voice" : body.via === "assistant" ? "assistant" : "text";
  const lang = typeof body.lang === "string" && /^(en|pcm|ha|yo|ig)$/.test(body.lang) ? body.lang : null;
  const d = c.staff ? await driverContext() : null;
  if (d) {
    const out = await createFieldReport({ source: "driver", via, text, tripId: d.trip?.id ?? null, tenantId: d.trip?.tenantId ?? d.driver?.tenantId ?? null, reporterUserId: d.v.user.id, lang }, c.actor);
    return NextResponse.json({ ok: true, id: out.id, message: "Sent to the control room. They will call you if needed." });
  }
  if (c.staff) return jsonError("Staff log incidents from the incident form.", 403);
  if (!c.phoneHash) return jsonError("Sign in with your phone first.", 401);
  const mine = await ownTripStatuses(c.phoneHash);
  const tripId = typeof body.tripId === "string" && mine.some((t) => t.tripId === body.tripId) ? body.tripId : mine.find((t) => t.tripStatus === "departed")?.tripId ?? mine[0]?.tripId ?? null;
  const out = await createFieldReport({ source: "passenger", via, text, tripId, reporterUserId: c.v?.user.id ?? null, reporterPhoneHash: c.phoneHash, lang }, c.actor);
  return NextResponse.json({ ok: true, id: out.id, message: tripId ? "Sent to the control room for your trip." : "Sent to the control room." });
}
