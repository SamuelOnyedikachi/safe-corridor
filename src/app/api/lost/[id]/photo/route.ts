import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { decryptBytes } from "@/lib/crypto";
import { lostRole } from "@/lib/lostItems";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = await getActiveViewer();
  if (!v) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const a = await lostRole(v, id);
  if (!a?.r.photoId) return new NextResponse("Not found", { status: 404 });
  const [f] = await db.select().from(schema.messageAttachments).where(eq(schema.messageAttachments.id, a.r.photoId));
  if (!f) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(decryptBytes(f.dataEnc)), { headers: { "content-type": f.mime, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" } });
}
