"use server";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, type Viewer } from "@/lib/auth";
import { isCentral, tenantIdsWith, OPERATOR_ROLES, agencyIds } from "@/lib/permissions";
import * as inc from "@/lib/incidents";
import { agencyGranted } from "@/lib/agency";
import { audit } from "@/lib/audit";

/** Operator room of the owning tenant, central room, super admin, or a granted agency may act. */
async function authorize(id: string, opts: { agencyOk?: boolean } = {}): Promise<Viewer> {
  const v = await getActiveViewer();
  if (!v) throw new Error("Unauthorized");
  const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, id));
  if (!i) throw new Error("Not found");
  if (v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, OPERATOR_ROLES).includes(i.tenantId)) return v;
  if (opts.agencyOk && (await agencyGranted(v, id))) return v;
  throw new Error("Forbidden");
}

const isOperatorFor = async (v: Viewer, id: string) => {
  const [i] = await db.select({ t: schema.incidents.tenantId }).from(schema.incidents).where(eq(schema.incidents.id, id));
  return !!i && (v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, OPERATOR_ROLES).includes(i.t));
};

export async function agencyAckAction(id: string) {
  const v = await getActiveViewer(); if (!v) throw new Error("Unauthorized");
  const { agencyAcknowledge } = await import("@/lib/agency");
  const r = await agencyAcknowledge(v, id); if (r.error) throw new Error(r.error);
  await audit(v.user.id, "agency_ack", "incident", id, null, await clientIp()); done(id);
}
export async function dispatchAction(id: string, unit: string, eta: string, notes: string) {
  const v = await getActiveViewer(); if (!v) throw new Error("Unauthorized");
  const { dispatchUnit } = await import("@/lib/agency");
  const n = Number(eta); const r = await dispatchUnit(v, id, unit, Number.isInteger(n) && n > 0 && n < 1440 ? n : null, notes || null);
  if (r.error) throw new Error(r.error);
  await audit(v.user.id, "agency_dispatch", "incident", id, unit.slice(0, 80), await clientIp()); done(id);
}
export async function dispatchStatusAction(incidentId: string, dispatchId: string, status: "on_scene" | "cleared") {
  const v = await getActiveViewer(); if (!v) throw new Error("Unauthorized");
  const { updateDispatch } = await import("@/lib/agency");
  const r = await updateDispatch(v, dispatchId, status); if (r.error) throw new Error(r.error); done(incidentId);
}
export async function commsAction(id: string, body: string) {
  const v = await getActiveViewer(); if (!v) throw new Error("Unauthorized");
  const { postComms } = await import("@/lib/agency");
  const r = await postComms(v, id, body, await isOperatorFor(v, id)); if (r.error) throw new Error(r.error); done(id);
}

const done = (id: string) => { revalidatePath(`/incidents/${id}`); revalidatePath("/control"); };

export async function ackIncident(id: string) { const v = await authorize(id, { agencyOk: true }); await inc.acknowledge(id, v.user.id); done(id); }
export async function confirmIncident(id: string, note?: string) { const v = await authorize(id); await inc.confirm(id, v.user.id, note); await audit(v.user.id, "incident_confirm", "incident", id, note ?? null, await clientIp()); done(id); }
export async function falseAlarmIncident(id: string, reason: string) {
  const v = await authorize(id);
  if (reason.trim().length < 4) throw new Error("Give a reason");
  await inc.falseAlarm(id, v.user.id, reason.trim()); done(id);
}
export async function handoffIncident(id: string, agencyTenantId: string, note?: string) {
  const v = await authorize(id);
  await inc.handoff(id, agencyTenantId, v.user.id, note); await audit(v.user.id, "agency_handoff", "incident", id, agencyTenantId, await clientIp()); done(id);
}
export async function closeIncidentAction(id: string, outcome: string) {
  const v = await authorize(id, { agencyOk: true });
  if (outcome.trim().length < 4) throw new Error("Describe the outcome");
  await inc.closeIncident(id, v.user.id, outcome.trim()); done(id);
}
export async function noteIncident(id: string, note: string) {
  const v = await authorize(id, { agencyOk: true });
  if (note.trim()) await inc.addNote(id, v.user.id, note.trim().slice(0, 1000)); done(id);
}

export async function reportIncident(_: { error?: string; ok?: string; id?: string }, fd: FormData): Promise<{ error?: string; ok?: string; id?: string }> {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in to report an incident." };
  const tripId = String(fd.get("tripId") ?? "");
  const trigger = String(fd.get("trigger") ?? "") as inc.Trigger;
  const reportedBy = String(fd.get("reportedBy") ?? "") as inc.ReportedBy;
  const description = String(fd.get("description") ?? "").trim().slice(0, 2000);
  const phoneRaw = String(fd.get("reporterPhone") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/.test(tripId)) return { error: "Pick a trip." };
  if (!inc.MANUAL_TRIGGERS.includes(trigger)) return { error: "Pick an incident type." };
  if (!inc.REPORTED_BY.includes(reportedBy)) return { error: "Say who reported it." };
  const [trip] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!trip) return { error: "Trip not found." };
  const ok = v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, [...OPERATOR_ROLES, "park_clerk"]).includes(trip.tenantId);
  if (!ok) return { error: "Not allowed for this trip." };
  const { normalizeNgPhone } = await import("@/lib/phone");
  const phone = phoneRaw ? normalizeNgPhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { error: "Reporter phone is not a valid Nigerian number." };
  const r = await inc.raiseManual({ tripId, trigger, reportedBy, description: description || null, reporterPhone: phone, actorUserId: v.user.id });
  await audit(v.user.id, "incident_manual", "incident", r.incident.id, trigger, await clientIp());
  // When the clerk used "Suggest type (AI)", record what was suggested next to what they chose (the person's choice wins).
  try {
    const s = JSON.parse(String(fd.get("aiSuggestion") ?? "") || "null") as { trigger?: string; severity?: string; summary?: string } | null;
    if (s?.trigger && r.created) await inc.appendEvent(r.incident.id, "ai_triage", v.user.id, `AI suggested ${String(s.trigger).slice(0, 30)} / ${String(s.severity ?? "?").slice(0, 10)}; staff chose ${trigger}.`, { suggested: { trigger: String(s.trigger).slice(0, 30), severity: String(s.severity ?? "").slice(0, 10) }, chosen: trigger });
  } catch { /* ignore a malformed hint */ }
  revalidatePath("/control"); revalidatePath(`/incidents/${r.incident.id}`); revalidatePath(`/park/trips/${tripId}`);
  return { ok: r.created ? "Incident logged. The control room has it." : "Added to the open incident of this type.", id: r.incident.id };
}

/* ---------------- Ambulances (operator room, central room, super admin) ---------------- */

/** Returns the error as a value (a thrown message is hidden in production builds). */
export async function ambulanceDispatchAction(id: string, providerId: string, hospitalId: string, note: string): Promise<string | null> {
  const v = await authorize(id);
  const { dispatchAmbulance } = await import("@/lib/ambulance");
  const r = await dispatchAmbulance(v, id, providerId, { hospitalId: /^[0-9a-f-]{36}$/i.test(hospitalId) ? hospitalId : null, note: note || null });
  if ("error" in r) return r.error ?? "Could not send the request.";
  done(id);
  return null;
}
export async function ambulanceCancelAction(id: string, dispatchId: string, reason: string): Promise<string | null> {
  const v = await authorize(id);
  const { cancelAmbulance } = await import("@/lib/ambulance");
  const r = await cancelAmbulance(v, dispatchId, reason || null);
  if ("error" in r) return r.error ?? "Could not cancel.";
  done(id);
  return null;
}
