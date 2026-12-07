import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { canUseMessages } from "@/lib/messages";
import { canUseCopilot } from "@/lib/ai/copilot";
import { getPrefs } from "@/lib/prefs";
import { getConsent } from "@/lib/movement/server";

export const dynamic = "force-dynamic";

/** What the shared overlays (assistant, messages) may show for the signed-in user. No personal data. */
export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ signedIn: false, ai: false, messages: false }, { headers: { "cache-control": "no-store" } });
  const mv = await getConsent(v.user.id).catch(() => ({ location: false, motion: false }));
  return NextResponse.json({ signedIn: true, ai: canUseCopilot(v), messages: canUseMessages(v), prefs: await getPrefs(v.user.id).catch(() => ({})), movement: { location: mv.location, motion: mv.motion } }, { headers: { "cache-control": "no-store" } });
}
