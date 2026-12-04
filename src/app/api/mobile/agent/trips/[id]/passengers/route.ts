import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isClerkFor } from "@/lib/permissions";
import { boardingView } from "@/lib/boardingView";
import { addPassenger } from "@/app/park/actions";
import { audit } from "@/lib/audit";
import { requestIp } from "@/lib/net";

export const dynamic = "force-dynamic";

/** Masked manifest for the agent app (views audited, like the web boarding screen). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const b = await boardingView(id);
  if (!b || !isClerkFor(v, b.t.tenantId)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await audit(v.user.id, "manifest_view", "trip", id, "mobile agent", requestIp(req));
  return NextResponse.json({ trip: { id, code: b.t.code, status: b.t.status, open: b.open, seats: b.veh.seats, minLevel: b.minL, required: b.required }, modes: b.modes, passengers: b.rows.map(({ ticketUrl: _t, ...r }) => r) });
}

/** Add a passenger: the same server action (and checks) as the web form. JSON fields match the form names. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const j = await req.json().catch(() => ({})) as Record<string, unknown>;
  const fd = new FormData();
  for (const [k, val] of Object.entries(j)) if (val != null && typeof val !== "object") fd.set(k, k === "consent" || k === "photoIdSeen" ? (val ? "on" : "") : String(val));
  try {
    const r = await addPassenger(id, {}, fd);
    return NextResponse.json(r, { status: r.error ? 400 : 200 });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 403 }); }
}
