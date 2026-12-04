import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { getPassengerSession } from "@/lib/directory";
import { hmac } from "@/lib/crypto";
import { sameOrigin } from "@/lib/net";
import type { Viewer } from "@/lib/auth";
import type { AiActor } from "./run";
import { aiMessage } from "./run";
import { aiOn } from "./config";
import type { AiFeature } from "./shared";

export type AiCaller = { actor: AiActor; v: Viewer | null; staff: boolean; phoneHash: string | null };

/** Who is calling an /api/ai route: a signed-in staff member, a passenger account, or a passenger phone-code session. */
export async function aiCaller(): Promise<AiCaller | null> {
  const v = await getActiveViewer();
  if (v) {
    const staff = v.user.accountType !== "passenger";
    return { v, staff, actor: { userId: v.user.id, key: `u:${v.user.id}`, kind: staff ? "staff" : "passenger" }, phoneHash: v.user.phone ? hmac(v.user.phone, "phone") : null };
  }
  const s = await getPassengerSession();
  if (s) return { v: null, staff: false, actor: { userId: null, key: `p:${s.phoneHash.slice(0, 24)}`, kind: "passenger" }, phoneHash: s.phoneHash };
  return null;
}

export const jsonError = (error: string, status = 400, code?: string) => NextResponse.json({ ok: false, error, code }, { status });

/** Common front door: same-origin, signed in, feature on. Returns the caller and parsed JSON body, or a response to send. */
export async function aiRequest(req: Request, feature: AiFeature, opts: { staffOnly?: boolean; maxBytes?: number } = {}): Promise<{ c: AiCaller; body: Record<string, unknown> } | { res: NextResponse }> {
  if (!sameOrigin(req)) return { res: jsonError("Bad origin", 403) };
  const c = await aiCaller();
  if (!c) return { res: jsonError("Sign in first.", 401) };
  if (opts.staffOnly && !c.staff) return { res: jsonError("Staff only.", 403) };
  if (!(await aiOn(feature))) return { res: jsonError(aiMessage("disabled"), 409, "disabled") };
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > (opts.maxBytes ?? 6_000_000)) return { res: jsonError("That file is too large. Use a smaller photo or a shorter recording.", 413) };
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return { res: jsonError("Bad request") };
  return { c, body };
}
