import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { allow } from "@/lib/rateLimit";
import { parseBBox, replayChunk } from "@/lib/replay/server";

export const dynamic = "force-dynamic";

/**
 * Map replay: history for one time window, scoped like the staff live map (see lib/replay/server.ts).
 * GET /api/replay?from=<ISO or ms>&to=<ISO or ms>[&bbox=w,s,e,n][&geofence=<id>]
 * The browser asks for aligned one-hour chunks and interpolates positions itself. Staff only; read-only.
 */
export async function GET(req: Request) {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Sign in with a staff account to replay the map." }, { status: 401 });
  if (!allow(`replay:${v.user.id}`, 240, 60_000)) return NextResponse.json({ error: "Too many replay requests. Wait a minute." }, { status: 429 });
  const u = new URL(req.url);
  const t = (s: string | null) => (s == null ? NaN : /^\d+$/.test(s) ? Number(s) : Date.parse(s));
  const from = t(u.searchParams.get("from")), to = t(u.searchParams.get("to"));
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return NextResponse.json({ error: "Give a time window: from and to." }, { status: 400 });
  const bbox = parseBBox(u.searchParams.get("bbox"));
  const geofenceId = u.searchParams.get("geofence");
  const r = await replayChunk(v, { from, to, bbox, geofenceId: geofenceId || null });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, chunk: r.chunk, label: r.label ?? null }, { headers: { "cache-control": "private, max-age=20" } });
}
