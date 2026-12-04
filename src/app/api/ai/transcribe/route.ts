import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { checkDataUrl, runAi } from "@/lib/ai/run";
import { AI_LABEL } from "@/lib/ai/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Voice report to text (Whisper). The recording is sent once and not stored; the text comes back to the person to check and send. */
export async function POST(req: Request) {
  const r = await aiRequest(req, "voice", { maxBytes: 8_000_000 });
  if ("res" in r) return r.res;
  const a = checkDataUrl(r.body.audio, "audio", 6_000_000);
  if (!a.ok) return jsonError(a.error);
  const audio = String(r.body.audio);
  const out = await runAi("voice", r.c.actor, audio.length, (p) => p.transcribe({ audio }));
  if (!out.ok) return jsonError(out.error, 422, out.code);
  const text = out.value.replace(/\s+/g, " ").trim().slice(0, 2000);
  if (!text) return jsonError("Nothing could be heard in that recording. Try again or type it.", 422, "empty");
  return NextResponse.json({ ok: true, label: AI_LABEL, text });
}
