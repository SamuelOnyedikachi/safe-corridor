import { getActiveViewer } from "@/lib/guard";
import { NextResponse } from "next/server";
import { clientIp } from "@/lib/auth";
import { canSeeReports } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { alarmsCsv, auditCsv, hotspotsCsv, periodOf, reportScope, tripsCsv, revenueCsv } from "@/lib/reports";

export const dynamic = "force-dynamic";
const FILES = { "trips.csv": tripsCsv, "alarms.csv": alarmsCsv, "hotspots.csv": hotspotsCsv, "revenue.csv": revenueCsv } as const;

/**
 * CSV exports. Operator admins get their own fleet; central and the super admin get everything (optionally one operator).
 * No passenger names, phones or coordinates are exported. Every download is written to the audit log. The audit log export is super admin only.
 */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const v = await getActiveViewer();
  if (!v || !canSeeReports(v)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const u = new URL(req.url);
  const p = periodOf(u.searchParams.get("from"), u.searchParams.get("to"));
  const operator = u.searchParams.get("operator");
  let body: string;
  if (file === "audit.csv") {
    if (!v.isSuperAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    body = await auditCsv(p);
  } else if (file in FILES) {
    body = await FILES[file as keyof typeof FILES](reportScope(v), p, operator);
  } else return NextResponse.json({ error: "Not found" }, { status: 404 });
  await audit(v.user.id, "report_export", "report", file, `${p.from} to ${p.to}${operator ? ` operator ${operator}` : ""}`, await clientIp());
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="safe-corridor-${file.replace(".csv", "")}-${p.from}-to-${p.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
