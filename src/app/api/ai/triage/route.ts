import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { triageText } from "@/lib/ai/triage";
import { AI_LABEL } from "@/lib/ai/shared";

export const dynamic = "force-dynamic";

/** Suggests an incident type and severity for a clerk's "Log incident" description. Nothing is raised here. */
export async function POST(req: Request) {
  const r = await aiRequest(req, "triage", { staffOnly: true });
  if ("res" in r) return r.res;
  const text = typeof r.body.text === "string" ? r.body.text.trim() : "";
  if (text.length < 5) return jsonError("Describe what happened first.");
  const t = await triageText(text, r.c.actor);
  return NextResponse.json({ ok: true, label: t.ai ? AI_LABEL : "Suggested by keyword rules, check before saving", trigger: t.trigger, severity: t.severity, summary: t.summary, confidence: t.confidence, ai: t.ai });
}
