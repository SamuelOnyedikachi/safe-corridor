import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { driverContext } from "@/lib/driver";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const d = v.memberships.some((m) => m.role === "driver") ? await driverContext() : null;
  return NextResponse.json({
    user: { id: v.user.id, name: v.user.displayName, email: v.user.email }, isSuperAdmin: v.isSuperAdmin,
    roles: v.memberships.map((m) => ({ role: m.role, tenantId: m.tenantId, tenant: m.tenantName })),
    activeTrip: d?.trip ? { id: d.trip.id, code: d.trip.code, status: d.trip.status } : null,
  });
}
