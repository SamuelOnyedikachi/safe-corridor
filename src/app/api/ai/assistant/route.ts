import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { assistantAnswer } from "@/lib/ai/assistant";

export const dynamic = "force-dynamic";

/** Passenger assistant. Answers only from the passenger's own trips' public (delayed, town-level) status. */
export async function POST(req: Request) {
  const r = await aiRequest(req, "assistant");
  if ("res" in r) return r.res;
  const msg = typeof r.body.message === "string" ? r.body.message.trim() : "";
  if (!msg) return jsonError("Type a message.");
  const a = await assistantAnswer(msg.slice(0, 500), r.c.phoneHash, r.c.actor);
  return NextResponse.json({ ok: true, ...a });
}
