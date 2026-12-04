import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { MANUAL_TRIGGERS, TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { runAi, extractJson, type AiActor } from "./run";
import { heuristicTriage, type TriageResult } from "./local";
import { maskPii } from "./mask";

const TriageSchema = z.object({
  trigger: z.preprocess((v) => String(v ?? "").toLowerCase().replace(/[^a-z_]/g, ""), z.enum(MANUAL_TRIGGERS as [Trigger, ...Trigger[]])).catch("other"),
  severity: z.enum(["low", "medium", "high"]).catch("medium"),
  summary: z.preprocess((v) => maskPii(String(v ?? "")).replace(/\s+/g, " ").trim().slice(0, 240), z.string()),
  confidence: z.coerce.number().min(0).max(1).catch(0.5),
});

export type Triage = TriageResult & { ai: boolean; model: string | null; error?: string };

/**
 * Classifies a free-text (or transcribed) report into an incident type and severity with a one-line summary.
 * It is only a suggestion: nothing is raised, escalated or changed until a person confirms. If the model is unavailable or its
 * answer is unusable, the local keyword rules give a fallback suggestion (marked ai: false).
 */
export async function triageText(text: string, actor: AiActor): Promise<Triage> {
  const clean = maskPii(text).slice(0, 2000);
  const out = await runAi("triage", actor, clean.length, (p) => p.text({
    task: "triage",
    system: "You triage road-transport safety reports from Nigeria. Reports may be in English, Nigerian Pidgin, Hausa, Yoruba or Igbo. Answer with one JSON object only.",
    prompt: `Classify the report between the tags. Return JSON with keys: trigger (one of ${MANUAL_TRIGGERS.join(", ")}), severity (low, medium or high: high = danger to life, violence, crash or a missing person), summary (one English sentence, at most 30 words, no names and no phone numbers), confidence (0 to 1).\n<input>${clean}</input>`,
    maxTokens: 200, temperature: 0,
  }));
  if (out.ok) {
    const p = TriageSchema.safeParse(extractJson(out.value) ?? {});
    if (p.success && p.data.summary) return { ...p.data, ai: true, model: out.model };
  }
  return { ...heuristicTriage(clean), ai: false, model: null, error: out.ok ? "invalid_output" : out.code };
}

/* ---------------- Field reports (driver app, passenger assistant, clerks) ---------------- */

export async function createFieldReport(a: { source: "driver" | "passenger" | "clerk"; via: "text" | "voice" | "assistant"; text: string; tripId?: string | null; tenantId?: string | null; reporterUserId?: string | null; reporterPhoneHash?: string | null; lang?: string | null }, actor: AiActor) {
  const text = a.text.trim().slice(0, 2000);
  let tenantId = a.tenantId ?? null;
  if (a.tripId && !tenantId) tenantId = (await db.select({ t: schema.trips.tenantId }).from(schema.trips).where(eq(schema.trips.id, a.tripId)))[0]?.t ?? null;
  const [row] = await db.insert(schema.fieldReports).values({
    source: a.source, via: a.via, tripId: a.tripId ?? null, tenantId, reporterUserId: a.reporterUserId ?? null, reporterPhoneHash: a.reporterPhoneHash ?? null,
    textEnc: encrypt(text), lang: a.lang ?? null,
  }).returning();
  const t = await triageText(text, actor);
  await db.update(schema.fieldReports).set({ aiTrigger: t.trigger, aiSeverity: t.severity, aiSummary: t.summary, aiConfidence: t.confidence, aiModel: t.ai ? t.model : "rules" }).where(eq(schema.fieldReports.id, row.id));
  try { const { publishLive } = await import("@/lib/bus"); await publishLive("report", { reportId: row.id }); } catch { /* live push is best effort */ }
  return { id: row.id, triage: t };
}

/** Reports this viewer may review: operator staff for their trips, the central room and super admin for all. */
export async function reportsFor(v: Viewer, status: "new" | "all" = "new") {
  const { scopeFor } = await import("@/lib/live");
  const scope = await scopeFor(v);
  if (!scope.all && !scope.tenantIds.length) return [];
  const conds = [];
  if (status === "new") conds.push(eq(schema.fieldReports.status, "new"));
  if (!scope.all) conds.push(inArray(schema.fieldReports.tenantId, scope.tenantIds));
  const rows = await db.select({ r: schema.fieldReports, code: schema.trips.code, plate: schema.vehicles.plate, operator: schema.tenants.name })
    .from(schema.fieldReports).leftJoin(schema.trips, eq(schema.trips.id, schema.fieldReports.tripId)).leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .leftJoin(schema.tenants, eq(schema.tenants.id, schema.fieldReports.tenantId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.fieldReports.createdAt)).limit(100);
  return rows.map(({ r, code, plate, operator }) => ({ ...r, text: safeDecrypt(r.textEnc), code, plate, operator }));
}
const safeDecrypt = (s: string) => { try { return decrypt(s); } catch { return ""; } };

export async function canReviewReport(v: Viewer, r: { tenantId: string | null }) {
  const { scopeFor } = await import("@/lib/live");
  const scope = await scopeFor(v);
  return scope.all || (!!r.tenantId && scope.tenantIds.includes(r.tenantId));
}

/** A person turns a report into an incident with the type and severity THEY chose (the AI suggestion is only pre-selected). */
export async function logReportAsIncident(v: Viewer, reportId: string, trigger: Trigger, severity: "low" | "medium" | "high", ip?: string | null) {
  const [r] = await db.select().from(schema.fieldReports).where(eq(schema.fieldReports.id, reportId));
  if (!r) return { error: "Report not found." };
  if (!(await canReviewReport(v, r))) return { error: "Not allowed." };
  if (r.status !== "new") return { error: "This report was already handled." };
  if (!r.tripId) return { error: "This report is not linked to a trip. Log the incident from the trip instead." };
  if (!MANUAL_TRIGGERS.includes(trigger)) return { error: "Pick an incident type." };
  const { raiseManual, appendEvent } = await import("@/lib/incidents");
  const text = safeDecrypt(r.textEnc);
  const res = await raiseManual({ tripId: r.tripId, trigger, reportedBy: r.source === "driver" ? "driver" : r.source === "passenger" ? "passenger" : "park_agent", description: text.slice(0, 2000), actorUserId: v.user.id });
  if (res.created && res.incident.severity !== severity) {
    await db.update(schema.incidents).set({ severity }).where(eq(schema.incidents.id, res.incident.id));
    await appendEvent(res.incident.id, "severity_set", v.user.id, `Severity set to ${severity} by staff when logging the report`, { from: res.incident.severity, to: severity });
  }
  if (r.aiTrigger) await appendEvent(res.incident.id, "ai_triage", v.user.id, `AI suggestion was ${TRIGGER_LABEL[r.aiTrigger as Trigger] ?? r.aiTrigger} (${r.aiSeverity}); staff chose ${TRIGGER_LABEL[trigger]} (${severity}).`, { model: r.aiModel, confidence: r.aiConfidence });
  await db.update(schema.fieldReports).set({ status: "logged", incidentId: res.incident.id, reviewedBy: v.user.id, reviewedAt: new Date() }).where(eq(schema.fieldReports.id, reportId));
  await audit(v.user.id, "field_report_logged", "field_report", reportId, `${trigger}/${severity}`, ip);
  return { ok: res.created ? "Incident logged." : "Added to the open incident of this type.", incidentId: res.incident.id };
}

export async function dismissReport(v: Viewer, reportId: string, ip?: string | null) {
  const [r] = await db.select().from(schema.fieldReports).where(eq(schema.fieldReports.id, reportId));
  if (!r) return { error: "Report not found." };
  if (!(await canReviewReport(v, r))) return { error: "Not allowed." };
  await db.update(schema.fieldReports).set({ status: "dismissed", reviewedBy: v.user.id, reviewedAt: new Date() }).where(and(eq(schema.fieldReports.id, reportId), eq(schema.fieldReports.status, "new")));
  await audit(v.user.id, "field_report_dismissed", "field_report", reportId, null, ip);
  return { ok: "Dismissed." };
}

export async function newReportCount(v: Viewer) {
  const { scopeFor } = await import("@/lib/live");
  const scope = await scopeFor(v);
  if (!scope.all && !scope.tenantIds.length) return 0;
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.fieldReports)
    .where(and(eq(schema.fieldReports.status, "new"), scope.all ? undefined : inArray(schema.fieldReports.tenantId, scope.tenantIds)));
  return r?.n ?? 0;
}

/** Staff apply a severity suggestion to an existing incident (a person confirms; nothing else is escalated automatically). */
export async function applySeverity(v: Viewer, incidentId: string, severity: "low" | "medium" | "high", note: string, ip?: string | null) {
  const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
  if (!i) return { error: "Not found." };
  if (i.severity === severity) return { ok: "Severity unchanged." };
  const { appendEvent } = await import("@/lib/incidents");
  await db.update(schema.incidents).set({ severity }).where(eq(schema.incidents.id, incidentId));
  await appendEvent(incidentId, "severity_set", v.user.id, note.slice(0, 300), { from: i.severity, to: severity, source: "ai_suggestion_confirmed" });
  await audit(v.user.id, "incident_severity", "incident", incidentId, `${i.severity}→${severity} (AI suggestion confirmed)`, ip);
  return { ok: `Severity set to ${severity}.` };
}
