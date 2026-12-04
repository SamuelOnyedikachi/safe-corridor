"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { clientIp, type Viewer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canAdminister, isCentral, OPERATOR_ROLES, tenantIdsWith } from "@/lib/permissions";
import { MANUAL_TRIGGERS } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import type { ActionResult } from "@/components/admin/ActionForm";
import { AI_LIMITS, getAiSettings, saveAiSettings, aiOn, type AiSettings } from "@/lib/ai/config";
import { AI_FEATURE_KEYS } from "@/lib/ai/shared";

async function viewer(): Promise<Viewer> {
  const v = await getActiveViewer();
  if (!v) throw new Error("Not signed in");
  return v;
}
const fail = (error: string): ActionResult => ({ error });
const SEV = ["low", "medium", "high"] as const;
type Sev = (typeof SEV)[number];

/* ---------------- Super admin: AI settings ---------------- */

export async function saveAiSettingsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await viewer();
  if (!v.isSuperAdmin) return fail("Only the super admin can change AI settings.");
  const cur = await getAiSettings();
  const next: AiSettings = { ...cur, features: { ...cur.features } };
  for (const k of AI_FEATURE_KEYS) next.features[k] = fd.get(`f_${k}`) === "on";
  next.keepIdImages = fd.get("keepIdImages") === "on";
  for (const k of Object.keys(AI_LIMITS) as (keyof typeof AI_LIMITS)[]) {
    const raw = String(fd.get(k) ?? "").trim();
    if (!raw) continue;
    const n = Number(raw); const [lo, hi] = AI_LIMITS[k];
    if (!Number.isFinite(n) || n < lo || n > hi) return fail(`${k}: enter a number from ${lo} to ${hi}.`);
    (next as unknown as Record<string, number>)[k] = Math.round(n);
  }
  await saveAiSettings(next, v.user.id);
  const off = AI_FEATURE_KEYS.filter((k) => !next.features[k]);
  await audit(v.user.id, "ai_settings", "platform", "ai", `off: ${off.join(",") || "none"}; keepIdImages=${next.keepIdImages}`, await clientIp());
  revalidatePath("/admin/ai");
  return { ok: "AI settings saved. Workers pick them up within a minute." };
}

/* ---------------- Control room: field reports ---------------- */

export async function reviewReportAction(reportId: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await viewer();
  const { logReportAsIncident, dismissReport } = await import("@/lib/ai/triage");
  const ip = await clientIp();
  if (fd.get("do") === "dismiss") { const r = await dismissReport(v, reportId, ip); revalidatePath("/control/reports"); return r; }
  const trigger = String(fd.get("trigger") ?? "") as Trigger;
  const severity = String(fd.get("severity") ?? "") as Sev;
  if (!MANUAL_TRIGGERS.includes(trigger) || !SEV.includes(severity)) return fail("Pick a type and a severity.");
  const r = await logReportAsIncident(v, reportId, trigger, severity, ip);
  revalidatePath("/control/reports"); revalidatePath("/control");
  return "error" in r && r.error ? fail(r.error) : { ok: r.ok };
}

/* ---------------- Incident page: brief and severity suggestion ---------------- */

async function incidentStaff(id: string): Promise<Viewer> {
  const v = await viewer();
  const [i] = await db.select({ t: schema.incidents.tenantId }).from(schema.incidents).where(eq(schema.incidents.id, id));
  if (!i || !(v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, OPERATOR_ROLES).includes(i.t))) throw new Error("Forbidden");
  return v;
}

export async function generateBriefAction(incidentId: string, _: ActionResult): Promise<ActionResult> {
  const v = await incidentStaff(incidentId);
  if (!(await aiOn("agencyBrief"))) return fail("The agency brief is switched off.");
  const { generateBrief } = await import("@/lib/ai/brief");
  const r = await generateBrief(incidentId, { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" });
  revalidatePath(`/incidents/${incidentId}`);
  return r.ok ? { ok: "Draft ready. Check and edit it before publishing." } : fail(r.error);
}

export async function publishBriefAction(incidentId: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await incidentStaff(incidentId);
  const { publishBrief } = await import("@/lib/ai/brief");
  const r = await publishBrief(v, incidentId, String(fd.get("body") ?? ""), await clientIp());
  revalidatePath(`/incidents/${incidentId}`);
  return "error" in r && r.error ? fail(r.error) : { ok: r.ok };
}

export async function suggestSeverityAction(incidentId: string, _: ActionResult): Promise<ActionResult> {
  const v = await incidentStaff(incidentId);
  const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incidentId));
  if (!i?.description) return fail("This incident has no description to read.");
  const { triageText } = await import("@/lib/ai/triage");
  const t = await triageText(i.description, { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" });
  return { ok: `${t.ai ? "AI suggested" : "Keyword rules suggest"}: ${t.severity} severity (${t.trigger}). ${t.summary}` };
}

export async function applySeverityAction(incidentId: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await incidentStaff(incidentId);
  const severity = String(fd.get("severity") ?? "") as Sev;
  if (!SEV.includes(severity)) return fail("Pick a severity.");
  const { applySeverity } = await import("@/lib/ai/triage");
  const r = await applySeverity(v, incidentId, severity, String(fd.get("note") ?? "").slice(0, 200), await clientIp());
  revalidatePath(`/incidents/${incidentId}`); revalidatePath("/control");
  return "error" in r && r.error ? fail(r.error) : { ok: r.ok };
}

/* ---------------- Hotspot suggestions ---------------- */

const canCorridors = (v: Viewer) => v.isSuperAdmin || v.memberships.some((m) => m.role === "corridor_admin" || m.role === "central_operator");

export async function hotspotAction(id: string, decision: "approve" | "dismiss", _: ActionResult): Promise<ActionResult> {
  const v = await viewer();
  if (!canCorridors(v)) return fail("Only corridor admins, the central room and the super admin can decide hotspots.");
  const h = await import("@/lib/ai/hotspots");
  const ip = await clientIp();
  const r = decision === "approve" ? await h.approveHotspot(v, id, ip) : await h.dismissHotspot(v, id, ip);
  revalidatePath("/admin/corridors/suggestions"); revalidatePath("/admin/corridors");
  return "error" in r && r.error ? fail(r.error) : { ok: r.ok };
}

export async function refreshHotspotsAction(_: ActionResult): Promise<ActionResult> {
  const v = await viewer();
  if (!canCorridors(v)) return fail("Not allowed.");
  if (!(await aiOn("hotspots"))) return fail("Hotspot suggestions are switched off.");
  const { refreshHotspots } = await import("@/lib/ai/hotspots");
  const n = await refreshHotspots();
  revalidatePath("/admin/corridors/suggestions");
  return { ok: `Recomputed: ${n} suggestion${n === 1 ? "" : "s"} open.` };
}

/* ---------------- Duplicates ---------------- */

export async function duplicateAction(entity: "vehicle" | "driver" | "passenger", aId: string, bId: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await viewer();
  if (!canAdminister(v)) return fail("Not allowed.");
  if (!(await aiOn("duplicates"))) return fail("Duplicate detection is switched off.");
  const d = await import("@/lib/ai/duplicates");
  const ip = await clientIp();
  const op = String(fd.get("do") ?? "");
  const keep = String(fd.get("keep") ?? "");
  let r: { ok?: string; error?: string };
  if (op === "different") r = await d.markNotDuplicate(v, entity, aId, bId, ip);
  else if (op === "same" && entity === "passenger") r = await d.markSamePerson(v, aId, bId, ip);
  else if (op === "noshow" && entity === "passenger") r = await d.noShowDuplicate(v, aId, bId, keep === aId ? bId : aId, ip);
  else if (op === "merge" && (keep === aId || keep === bId)) {
    const drop = keep === aId ? bId : aId;
    r = entity === "vehicle" ? await d.mergeVehicles(v, keep, drop, ip) : entity === "driver" ? await d.mergeDrivers(v, keep, drop, ip) : { error: "Passengers are never merged (manifests are legal records)." };
  } else r = { error: "Pick what to do." };
  revalidatePath("/admin/duplicates");
  return r.error ? fail(r.error) : { ok: r.ok };
}

/* ---------------- Finance: explain a settlement flag ---------------- */

export async function explainFlagAction(flag: string, _: ActionResult): Promise<ActionResult> {
  const v = await viewer();
  if (!(v.isSuperAdmin || v.memberships.some((m) => m.role === "finance" || m.role === "owner_admin"))) return fail("Not allowed.");
  const { explainFlag } = await import("@/lib/ai/settlement");
  let f;
  try { f = JSON.parse(flag); } catch { return fail("Bad flag."); }
  const text = await explainFlag(f, { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" });
  return { ok: text };
}
