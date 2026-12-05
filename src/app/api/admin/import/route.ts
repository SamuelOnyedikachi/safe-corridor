import { NextResponse } from "next/server";
import { getActiveViewer } from "@/lib/guard";
import { isSuper, isCentral, tenantIdsWith, canImport } from "@/lib/permissions";
import { IMPORT_KINDS, type ImportKind, templateCsv, runImport, parseTabular } from "@/lib/import";
import { clientIp, type Viewer } from "@/lib/auth";

/** Passenger manifests can also be imported by park clerks (their own operator only); everything else needs canImport. */
const clerkTenants = (v: Viewer) => tenantIdsWith(v, ["park_clerk", "owner_admin"]);
const mayImport = (v: Viewer, kind: string) => canImport(v) || (kind === "passengers" && clerkTenants(v).length > 0);

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const v = await getActiveViewer();
  const kind = new URL(req.url).searchParams.get("kind") as ImportKind;
  if (!v || !mayImport(v, kind)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!IMPORT_KINDS.includes(kind)) return NextResponse.json({ error: "Unknown kind" }, { status: 400 });
  const body = templateCsv(kind);
  return new NextResponse(body, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind}-template.csv"` },
  });
}

export async function POST(req: Request) {
  const v = await getActiveViewer();
  if (!v) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const fd = await req.formData();
  const kind = String(fd.get("kind") ?? "") as ImportKind;
  if (!mayImport(v, kind)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!IMPORT_KINDS.includes(kind)) return NextResponse.json({ error: "Unknown kind" }, { status: 400 });
  if (kind === "operators" && !isSuper(v)) return NextResponse.json({ error: "Only the platform admin can import operators." }, { status: 403 });
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a CSV or Excel file." }, { status: 400 });
  if (file.size > 7_500_000) return NextResponse.json({ error: "File is larger than 7.5 MB." }, { status: 400 });
  const dryRun = String(fd.get("dryRun") ?? "1") !== "0";
  const tenantId = String(fd.get("tenantId") ?? "") || null;
  const tenantIds = isSuper(v) ? null : kind === "passengers" ? clerkTenants(v) : isCentral(v) ? null : tenantIdsWith(v, ["owner_admin"]);
  if (tenantId && tenantIds && !tenantIds.includes(tenantId)) return NextResponse.json({ error: "Not allowed for that operator." }, { status: 403 });
  const buf = Buffer.from(await file.arrayBuffer());
  let rows: Record<string, string>[] = [];
  try {
    ({ rows } = await parseTabular(buf, file.name));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not read that file." }, { status: 400 });
  }
  if (!rows.length) return NextResponse.json({ error: "No data rows in that file." }, { status: 400 });
  const result = await runImport(kind, rows, {
    actorUserId: v.user.id, tenantIds, defaultTenantId: tenantId, dryRun,
    applyRoutesToAllOperators: (isSuper(v) || isCentral(v)) && !tenantId,
    ip: await clientIp(),
  });
  const { annotateImport } = await import("@/lib/ai/importMatch");
  return NextResponse.json(await annotateImport(kind, result, { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" }, tenantIds));
}
