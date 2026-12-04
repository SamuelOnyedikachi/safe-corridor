import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canViewManifest } from "@/lib/permissions";
import { nearestTown } from "@/lib/towns";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { runAi, type AiActor } from "./run";
import { maskPii } from "./mask";
import { mockTextAnswer } from "./mock";

const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
/** Timeline entries an agency may read in a brief. Proximity alerts, escalation internals and next-of-kin messages stay out. */
const SHAREABLE = new Set(["raised", "acknowledged", "confirmed", "agency_handoff", "agency_feed", "agency_ack", "dispatch", "dispatch_update", "comms", "note", "severity_set", "closed", "false_alarm"]);

/**
 * Facts for an agency brief: only what a granted agency officer may see. Passenger counts are included only when
 * canViewManifest() allows an agency officer with a grant (it does while the incident is active), never names, phones or NIN.
 */
export async function briefFacts(incidentId: string) {
  const [row] = await db.select({ i: schema.incidents, plate: schema.vehicles.plate, model: schema.vehicles.model, color: schema.vehicles.color, operator: schema.tenants.name })
    .from(schema.incidents).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.incidents.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.incidents.tenantId))
    .where(eq(schema.incidents.id, incidentId));
  if (!row) return null;
  const { i } = row;
  const trip = i.tripId ? (await db.select({ t: schema.trips, r: schema.routes }).from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(eq(schema.trips.id, i.tripId)))[0] : undefined;
  const grants = await db.select({ a: schema.agencyGrants.agencyTenantId }).from(schema.agencyGrants).where(and(eq(schema.agencyGrants.incidentId, incidentId), gt(schema.agencyGrants.expiresAt, new Date())));
  const active = ["open", "acknowledged", "confirmed"].includes(i.status);
  const agencyViewer = { user: { id: "agency" }, isSuperAdmin: false, memberships: [{ role: "agency_officer", tenantId: grants[0]?.a ?? "none", tenantName: "", tenantType: "agency" }] } as unknown as Viewer;
  const manifestOk = !!trip && grants.length > 0 && active && canViewManifest(agencyViewer, { tenantId: trip.t.tenantId }, { activeIncident: active, agencyGranted: grants.length > 0 });
  let passengers: number | null = null, children: number | null = null;
  if (manifestOk && trip) {
    const [c] = await db.select({ n: sql<number>`count(*) filter (where boarding_status <> 'no_show')::int`, kids: sql<number>`count(*) filter (where age_band = 'child' and boarding_status <> 'no_show')::int` }).from(schema.passengers).where(eq(schema.passengers.tripId, trip.t.id));
    passengers = c?.n ?? 0; children = c?.kids ?? 0;
  }
  const events = await db.select().from(schema.incidentEvents).where(eq(schema.incidentEvents.incidentId, incidentId)).orderBy(asc(schema.incidentEvents.id));
  const timeline = events.filter((e) => SHAREABLE.has(e.type)).slice(-10).map((e) => `${fmt(e.at)} ${e.type.replace(/_/g, " ")}${e.note ? `: ${maskPii(e.note).slice(0, 140)}` : ""}`);
  const pos = i.lat != null && i.lon != null ? nearestTown([i.lon, i.lat]) : trip?.t.lastLat != null && trip.t.lastLon != null ? nearestTown([trip.t.lastLon, trip.t.lastLat]) : null;
  return {
    type: TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger, severity: i.severity, status: i.status.replace("_", " "), raisedAt: fmt(i.createdAt),
    near: pos ? `${pos.name}, ${pos.state}` : null, vehicle: [row.plate, row.color, row.model].filter(Boolean).join(" "), operator: row.operator,
    route: trip ? `${trip.r.origin} → ${trip.r.destination}` : null, tripCode: trip?.t.code ?? null,
    description: i.description ? maskPii(i.description).slice(0, 400) : null, passengers, children, timeline, manifestShared: manifestOk,
  };
}

/** Generates (or regenerates) the draft brief. Staff must review and publish it before agencies see it in the timeline. */
export async function generateBrief(incidentId: string, actor: AiActor): Promise<{ ok: true; body: string } | { ok: false; error: string }> {
  const facts = await briefFacts(incidentId);
  if (!facts) return { ok: false, error: "Incident not found." };
  const factsJson = JSON.stringify(facts);
  const out = await runAi("agencyBrief", actor, factsJson.length, (p) => p.text({
    task: "brief",
    system: "You write short, factual handoff briefs for Nigerian emergency agencies (Police, NSCDC, FRSC, NEMA). Use only the facts given. Never invent details. No names, phone numbers or NIN. Plain text, at most 6 short lines.",
    prompt: `Write the brief from these facts. Start with the type, severity and last known area; then the vehicle and operator; then people on board if given; then what has happened so far.\n<facts>${factsJson}</facts>`,
    maxTokens: 300, temperature: 0.2,
  }));
  // If the model is down, staff still get a plain template draft (marked as not AI-written) they can edit.
  const body = (out.ok && out.value.trim() ? maskPii(out.value.trim()) : mockTextAnswer("brief", `<facts>${factsJson}</facts>`)).slice(0, 1500);
  const model = out.ok ? out.model : "template";
  await db.insert(schema.aiBriefs).values({ incidentId, body, status: "draft", model, generatedBy: actor.kind === "staff" ? actor.userId ?? null : null })
    .onConflictDoUpdate({ target: schema.aiBriefs.incidentId, set: { body, status: "draft", model, generatedAt: new Date(), generatedBy: actor.kind === "staff" ? actor.userId ?? null : null, editedBy: null, editedAt: null } });
  return { ok: true, body };
}

export async function getBrief(incidentId: string) {
  const [b] = await db.select().from(schema.aiBriefs).where(eq(schema.aiBriefs.incidentId, incidentId));
  return b ?? null;
}

/** A person publishes the (possibly edited) brief into the hash-chained timeline as "AI brief". */
export async function publishBrief(v: Viewer, incidentId: string, body: string, ip?: string | null) {
  const text = maskPii(body.trim()).slice(0, 1500);
  if (text.length < 10) return { error: "The brief is empty." };
  const cur = await getBrief(incidentId);
  const edited = !cur || cur.body !== text;
  await db.insert(schema.aiBriefs).values({ incidentId, body: text, status: "published", model: cur?.model ?? "staff", publishedBy: v.user.id, publishedAt: new Date(), editedBy: edited ? v.user.id : null, editedAt: edited ? new Date() : null })
    .onConflictDoUpdate({ target: schema.aiBriefs.incidentId, set: { body: text, status: "published", publishedBy: v.user.id, publishedAt: new Date(), ...(edited ? { editedBy: v.user.id, editedAt: new Date() } : {}) } });
  const { appendEvent } = await import("@/lib/incidents");
  await appendEvent(incidentId, "ai_brief", v.user.id, text, { model: cur?.model ?? null, editedByStaff: edited });
  await audit(v.user.id, "ai_brief_publish", "incident", incidentId, edited ? "edited" : "as drafted", ip);
  return { ok: "Brief published to the agencies on this incident." };
}

/** Worker: draft briefs for active incidents that agencies were given (manual handoff or automatic feed) and that have none yet. */
export async function runBriefs(max = 5) {
  const rows = await db.execute<{ id: string }>(sql`select i.id from incidents i where i.status in ('open','acknowledged','confirmed')
    and exists (select 1 from agency_grants g where g.incident_id = i.id and g.expires_at > now())
    and not exists (select 1 from ai_briefs b where b.incident_id = i.id) order by i.created_at desc limit ${max}`);
  let n = 0;
  for (const r of rows) { const out = await generateBrief(r.id, { kind: "system", key: "system" }); if (out.ok) n++; }
  return n;
}

/** Published briefs for incidents shared with these agencies (for the agency app). */
export async function publishedBriefs(incidentIds: string[]) {
  if (!incidentIds.length) return new Map<string, string>();
  const rows = await db.select().from(schema.aiBriefs).where(and(inArray(schema.aiBriefs.incidentId, incidentIds), eq(schema.aiBriefs.status, "published")));
  return new Map(rows.map((r) => [r.incidentId, r.body]));
}
