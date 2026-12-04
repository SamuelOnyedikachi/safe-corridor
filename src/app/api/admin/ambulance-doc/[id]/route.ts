import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { decryptBytes } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Super admin only: download an ambulance application document (decrypted on the fly; every download is audited). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = await getActiveViewer();
  if (!v?.isSuperAdmin) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [d] = await db.select().from(schema.ambulanceDocuments).where(eq(schema.ambulanceDocuments.id, id));
  if (!d) return new Response("Not found", { status: 404 });
  await audit(v.user.id, "ambulance_document_view", "ambulance_provider", d.providerId, d.name, await clientIp());
  return new Response(new Uint8Array(decryptBytes(d.dataEnc)), { headers: { "content-type": d.mime, "content-disposition": `attachment; filename="${d.name.replace(/"/g, "")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
