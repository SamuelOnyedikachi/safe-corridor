import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { canUseMessages, messageDirectory, messageTenantIds } from "@/lib/messages";

export const dynamic = "force-dynamic";

/** Operators, drivers and routes this staff member may message (for "New message"). */
export async function GET() {
  const v = await getActiveViewer();
  if (!v || !canUseMessages(v)) return NextResponse.json({ ok: false }, { status: 401 });
  const ids = messageTenantIds(v);
  if (ids !== null && ids.length === 0) return NextResponse.json({ ok: true, tenants: [], drivers: [], routes: [] });
  return NextResponse.json({ ok: true, ...(await messageDirectory(v)) });
}
