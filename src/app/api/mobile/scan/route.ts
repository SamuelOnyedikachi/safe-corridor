import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { scanTicket } from "@/lib/arrival";
import { requestIp } from "@/lib/net";
import { allowShared } from "@/lib/rateLimit";

/** Boarding scan (clerk/agent) or scan-out (destination park). Same checks as the web scanner. */
export async function POST(req: Request) {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await allowShared(`scan:${v.user.id}`, 120, 60_000))) return NextResponse.json({ error: "Too many scans." }, { status: 429 });
  const j = await req.json().catch(() => ({})) as { raw?: string; mode?: string };
  const mode = j.mode === "disembark" ? "disembark" : "board";
  const r = await scanTicket(v, String(j.raw ?? "").slice(0, 600), mode, requestIp(req));
  return NextResponse.json(r, { status: "error" in r && r.error ? 400 : 200 });
}
