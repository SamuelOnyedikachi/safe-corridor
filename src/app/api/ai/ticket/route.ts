import { NextResponse } from "next/server";
import { aiRequest, jsonError } from "@/lib/ai/http";
import { checkDataUrl } from "@/lib/ai/run";
import { readImage, ticketSuggestion } from "@/lib/ai/vision";
import { AI_LABEL } from "@/lib/ai/shared";
import { tenantIdsWith } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

/**
 * Ticket snap. The photo goes to the vision model; the JSON is validated, then matched locally (and with embeddings) to known
 * parks, operators and trips. Nothing is saved here: the client pre-fills the form and the person checks and submits it.
 * target "travel" = passenger self-report form; "boarding" = clerk's add-passenger form.
 */
export async function POST(req: Request) {
  const r = await aiRequest(req, "ticketSnap");
  if ("res" in r) return r.res;
  const { c, body } = r;
  const img = checkDataUrl(body.image, "image", 4_000_000);
  if (!img.ok) return jsonError(img.error);
  const target = body.target === "boarding" ? "boarding" : "travel";
  if (target === "boarding" && !c.staff) return jsonError("Staff only.", 403);
  const out = await readImage("ticket", String(body.image), c.actor);
  if (!out.ok) return jsonError(out.error, 422, out.code);
  const tenantIds = c.staff && c.v && !c.v.isSuperAdmin ? tenantIdsWith(c.v, ["owner_admin", "control_operator", "park_clerk", "park_manager"]) : null;
  const s = await ticketSuggestion(out.data, out.model, c.actor, { tenantIds: target === "boarding" ? tenantIds : null });
  const f = s.fields;
  const fill: Record<string, string> = {};
  const notes: string[] = [];
  if (target === "travel") {
    if (f.passengerName) fill.name = f.passengerName;
    const park = s.originParks[0];
    if (park && park.score >= 55) fill.parkId = park.id;
    const op = s.operators[0];
    if (op && op.score >= 55) fill.tenantId = op.id;
    if (f.plate) fill.plate = f.plate.toUpperCase();
    if (f.date) fill.travelDate = f.date;
    if (f.seat) fill.seat = f.seat;
    const trip = s.trips[0];
    if (trip && trip.score >= 60) { fill.tripId = trip.tripId; notes.push(`Looks like trip ${trip.code} (${trip.route}, ${trip.score}% match: ${trip.reasons.join(", ")}). A clerk still confirms it.`); }
    if (f.ticketNumber || f.destinationPark || f.to) fill.notes = [f.ticketNumber ? `Ticket ${f.ticketNumber}` : null, (f.destinationPark ?? f.to) ? `to ${s.destParks[0]?.score && s.destParks[0].score >= 55 ? s.destParks[0].name : f.destinationPark ?? f.to}` : null, f.time ? `departing ${f.time}` : null].filter(Boolean).join(", ");
    fill.aiAssisted = "1";
  } else {
    if (f.passengerName) fill.name = f.passengerName;
    if (f.seat && /^\d+$/.test(f.seat)) fill.seatNo = String(Number(f.seat));
    if (f.fareNaira) fill.fareNaira = String(f.fareNaira);
    if (f.ticketNumber) fill.paymentRef = f.ticketNumber;
  }
  if (park(s.originParks) === null && (f.originPark || f.from)) notes.push(`Park "${f.originPark ?? f.from}" was not matched; pick it by hand.`);
  if (target === "travel" && s.operators.length && s.operators[0]!.score < 55 && f.operator) notes.push(`Operator "${f.operator}" was not matched with confidence; pick it by hand.`);
  return NextResponse.json({ ok: true, label: AI_LABEL, fill, notes, fields: f, candidates: { operators: s.operators, originParks: s.originParks, destParks: s.destParks, trips: s.trips } });
}

const park = (c: { score: number }[]) => (c[0] && c[0].score >= 55 ? c[0] : null);
