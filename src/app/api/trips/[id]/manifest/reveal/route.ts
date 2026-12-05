import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { revealPassengerField } from "@/lib/manifestAccess";
import { allowShared } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { id } = await params;
  if (!(await allowShared(`reveal:${v.user.id}`, 40, 60_000))) return NextResponse.json({ error: "Too many reveals. Wait a moment." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  const r = await revealPassengerField(v, id, String(body.passengerId ?? ""), String(body.field ?? ""), await clientIp());
  if ("error" in r) return NextResponse.json(r, { status: 403 });
  return NextResponse.json(r);
}
