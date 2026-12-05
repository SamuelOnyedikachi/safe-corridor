import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { checkDataUrl } from "@/lib/ai/run";
import { readManifestPhoto } from "@/lib/ai/manifestSnap";
import { AI_LABEL } from "@/lib/ai/shared";
import { db, schema } from "@/db";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(req: Request) {
  const r = await aiRequest(req, "manifestSnap");
  if ("res" in r) return r.res;
  const { c, body } = r;
  if (!c.staff) return jsonError("Staff only.", 403);
  const img = checkDataUrl(body.image, "image", 4_000_000);
  if (!img.ok) return jsonError(img.error);
  const out = await readManifestPhoto(String(body.image), c.actor);
  if (!out.ok) return jsonError(out.error, 422, out.code);
  const tripId = String(body.tripId ?? "");
  if (/^[0-9a-f-]{36}$/.test(tripId) && c.v) {
    await db.insert(schema.manifestPhotos).values({ tripId, uploadedBy: c.v.user.id, suggestion: { rows: out.rows, model: out.model }, status: "pending" });
  }
  return NextResponse.json({ ok: true, label: AI_LABEL, rows: out.rows });
}
