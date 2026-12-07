import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { revealPassengerField, revealPassengerRows } from "@/lib/manifestAccess";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { id } = await params;
  if (!(await allowShared(`reveal:${v.user.id}`, 40, 60_000))) return NextResponse.json({ error: "Too many reveals. Wait a moment." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  // Whole rows (the per-row eye and "Show all"): every field of each passenger, one audit entry per passenger.
  if (Array.isArray(body.passengerIds)) {
    const rows = await revealPassengerRows(v, id, body.passengerIds.map(String), await clientIp());
    if ("error" in rows) return NextResponse.json(rows, { status: 403 });
    return NextResponse.json(rows);
  }
  const r = await revealPassengerField(v, id, String(body.passengerId ?? ""), String(body.field ?? ""), await clientIp());
  if ("error" in r) return NextResponse.json(r, { status: 403 });
  return NextResponse.json(r);
}
