import { NextResponse } from "next/server";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { familyLiveView } from "@/lib/familyLinks";
import { familyFrame } from "@/lib/familyStream";

export const dynamic = "force-dynamic";

/** Polling fallback for the live stream: the same sanitised frame, for this link's vehicle only. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!allow(`share-live:${await clientIp()}`, 120, 10 * 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const s = await familyLiveView(token);
  if (!s) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json(familyFrame(s as unknown as Record<string, unknown>), { headers: { "Cache-Control": "no-store" } });
}
