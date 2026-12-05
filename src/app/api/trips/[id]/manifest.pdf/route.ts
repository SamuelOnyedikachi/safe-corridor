import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { manifestContext } from "@/lib/manifestAccess";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { buildManifestPdf, ensureSealedPdf } from "@/lib/manifest";
import { canExportManifestPdf, manifestRoleLabel } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const deny = "Open the sealed manifest in the platform. Only FRSC and a super admin may export a PDF, and only with a reason.";

/** GET is locked: operators, drivers and parks view the sealed record in the app instead of downloading a file. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (v && /^[0-9a-f-]{36}$/.test(id)) await audit(v.user.id, "manifest_pdf_denied", "trip", id, "get", await clientIp());
  return new Response(deny, { status: 403, headers: { "Cache-Control": "no-store" } });
}

/** Watermarked PDF export for super admin and FRSC only. A reason is required and audited. The stored seal hash is not overwritten. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getActiveViewer();
  if (!v || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, id));
  if (!t) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const ip = await clientIp();
  const acc = await manifestContext(v, t);
  if (!acc.ok || !canExportManifestPdf(v, acc.ctx.isFrsc)) {
    await audit(v.user.id, "manifest_pdf_denied", "trip", id, "export", ip);
    return new Response(deny, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const fd = await req.formData().catch(() => null);
  const reason = String(fd?.get("reason") ?? "").trim().slice(0, 300);
  if (reason.length < 8) {
    await audit(v.user.id, "manifest_pdf_denied", "trip", id, "no_reason", ip);
    return new Response("Enter a reason of at least 8 characters for this export.", { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const sealed = await ensureSealedPdf(id);
  if ("error" in sealed) {
    return new Response(sealed.error === "not_closed" ? "This manifest has not been closed yet." : "Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date()) + " WAT";
  const stamp = `${v.user.displayName} · ${manifestRoleLabel(v, acc.ctx.isFrsc)} · ${when}`;
  const pdf = await buildManifestPdf(id, t.manifestClosedAt ?? new Date(), null, { watermark: `EXPORT ${stamp} · ${reason}` });
  await audit(v.user.id, "manifest_pdf_export", "trip", id, `sha256=${sealed.hash} intact=${sealed.intact} reason=${reason}`, ip);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="manifest-${t.code}.pdf"`,
      "X-Manifest-SHA256": sealed.hash,
      "Cache-Control": "no-store",
    },
  });
}
