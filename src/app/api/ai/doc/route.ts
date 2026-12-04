import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { checkDataUrl } from "@/lib/ai/run";
import { readImage } from "@/lib/ai/vision";
import { normPlate } from "@/lib/ai/local";
import { AI_LABEL } from "@/lib/ai/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

/** Vehicle document expiry reading (staff only): fills the insurance or roadworthiness expiry date in the vehicle form. */
export async function POST(req: Request) {
  const r = await aiRequest(req, "docExpiry", { staffOnly: true });
  if ("res" in r) return r.res;
  const img = checkDataUrl(r.body.image, "image", 4_000_000);
  if (!img.ok) return jsonError(img.error);
  const out = await readImage("doc", String(r.body.image), r.c.actor);
  if (!out.ok) return jsonError(out.error, 422, out.code);
  const d = out.data;
  const fill: Record<string, string> = {};
  const notes: string[] = [];
  const field = d.documentType === "roadworthiness" ? "roadworthinessExpires" : d.documentType === "insurance" ? "insuranceExpires" : String(r.body.field ?? "");
  if (d.expiryDate && (field === "insuranceExpires" || field === "roadworthinessExpires")) fill[field] = d.expiryDate;
  else if (d.expiryDate) notes.push(`Expiry date read as ${d.expiryDate}, but the document type is unclear; enter it in the right box.`);
  if (d.documentType !== "other") notes.push(`${d.documentType === "insurance" ? "Insurance certificate" : "Roadworthiness certificate"}${d.issuer ? ` from ${d.issuer}` : ""}.`);
  const plate = typeof r.body.plate === "string" ? r.body.plate : "";
  if (d.plate && plate && normPlate(d.plate) !== normPlate(plate)) notes.push(`Warning: the document is for plate ${d.plate}, not ${plate}.`);
  return NextResponse.json({ ok: true, label: AI_LABEL, fill, notes, fields: d });
}
