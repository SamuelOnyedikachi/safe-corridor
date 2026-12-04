import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { checkDataUrl } from "@/lib/ai/run";
import { readImage } from "@/lib/ai/vision";
import { AI_LABEL } from "@/lib/ai/shared";
import { maskNinLast4 } from "@/lib/ai/mask";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

const TYPE_LABEL: Record<string, string> = { voter_card: "Voter card", drivers_licence: "Driver licence", passport: "International passport", nin_slip: "NIN slip / card", other: "Other photo ID" };

/**
 * ID snap at boarding (staff only). The photo is used for this one extraction and then dropped (kept encrypted only if the super
 * admin switched "keep ID images" on). The clerk still ticks "I saw the passenger's photo ID" themselves; NIN stays optional.
 */
export async function POST(req: Request) {
  const r = await aiRequest(req, "idSnap", { staffOnly: true });
  if ("res" in r) return r.res;
  const img = checkDataUrl(r.body.image, "image", 4_000_000);
  if (!img.ok) return jsonError(img.error);
  const out = await readImage("id", String(r.body.image), r.c.actor);
  if (!out.ok) return jsonError(out.error, 422, out.code);
  const d = out.data;
  const fill: Record<string, string> = {};
  if (d.fullName) fill.name = d.fullName;
  if (d.nin) fill.nin = d.nin;
  const notes: string[] = [];
  if (d.idType && d.idType !== "other") notes.push(`Document looks like: ${TYPE_LABEL[d.idType]}. Tick "I saw the passenger's photo ID" yourself after checking the face.`);
  if (d.nin) notes.push(`NIN read as ${maskNinLast4(d.nin)}. Check it against the card.`);
  return NextResponse.json({ ok: true, label: AI_LABEL, fill, notes, suggest: { photoIdType: d.idType ?? null } });
}
