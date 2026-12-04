import { and, eq, gt, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canViewManifest, agencyIds } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { sha256 } from "@/lib/manifest";

export const dynamic = "force-dynamic";

/** Sealed manifest PDF. Same access rule as the manifest page; every download is audited with the hash. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Unauthorized", { status: 401 });
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, id));
  if (!t) return new Response("Not found", { status: 404 });
  const active = await db.select({ id: schema.incidents.id }).from(schema.incidents).where(and(eq(schema.incidents.tripId, id), inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"])));
  const ag = agencyIds(v);
  const granted = ag.length ? await db.select({ id: schema.agencyGrants.incidentId }).from(schema.agencyGrants).innerJoin(schema.incidents, eq(schema.incidents.id, schema.agencyGrants.incidentId))
    .where(and(eq(schema.incidents.tripId, id), inArray(schema.agencyGrants.agencyTenantId, ag), gt(schema.agencyGrants.expiresAt, new Date()))) : [];
  const destParkTenantIds = t.destParkId ? (await db.select({ a: schema.parks.authorityTenantId }).from(schema.parks).where(eq(schema.parks.id, t.destParkId))).map((x) => x.a).filter(Boolean) as string[] : [];
  const { cistechManifestRead } = await getSettings();
  const ip = await clientIp();
  if (!canViewManifest(v, { tenantId: t.tenantId, destParkTenantIds }, { activeIncident: active.length > 0, agencyGranted: granted.length > 0, cistechRead: cistechManifestRead })) {
    await audit(v.user.id, "manifest_pdf_denied", "trip", id, null, ip);
    return new Response("Forbidden", { status: 403 });
  }
  if (!t.manifestPdf || !t.manifestSha256) return new Response("This manifest has not been closed yet, or its PDF was removed by retention (the hash is kept).", { status: 404 });
  const ok = sha256(t.manifestPdf) === t.manifestSha256;
  await audit(v.user.id, "manifest_pdf_download", "trip", id, `sha256=${t.manifestSha256} intact=${ok}`, ip);
  return new Response(new Uint8Array(t.manifestPdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="manifest-${t.code}.pdf"`, "X-Manifest-SHA256": t.manifestSha256, "Cache-Control": "no-store" } });
}
