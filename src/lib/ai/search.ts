import { z } from "zod";
import { and, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { TOWNS } from "@/lib/towns";
import { haversineM } from "@/lib/geo";
import { MANUAL_TRIGGERS, TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { runAi, extractJson, type AiActor } from "./run";
import { heuristicSearch, nameSimilarity, type SearchFilters } from "./local";
import { matchNames } from "./match";
import { maskPii } from "./mask";

const ALL_TRIGGERS = [...new Set([...MANUAL_TRIGGERS, "passenger_panic", "duress"])] as string[];
const arr = (allowed?: string[]) => z.preprocess((v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).toLowerCase().trim()).filter((x) => !allowed || allowed.includes(x)), z.array(z.string())).catch([]);
const Filters = z.object({
  triggers: arr(ALL_TRIGGERS), severity: arr(["low", "medium", "high"]), status: arr(["open", "acknowledged", "confirmed", "false_alarm", "closed"]),
  sinceDays: z.preprocess((v) => (v == null || v === "" ? null : Number(v)), z.number().int().min(1).max(365).nullable()).catch(null),
  near: z.preprocess((v) => (v ? String(v).slice(0, 60) : null), z.string().nullable()).catch(null),
  operator: z.preprocess((v) => (v ? String(v).slice(0, 60) : null), z.string().nullable()).catch(null),
  text: z.preprocess((v) => (v ? String(v).slice(0, 60) : null), z.string().nullable()).catch(null),
  actions: arr(), actor: z.preprocess((v) => (v ? String(v).slice(0, 40) : null), z.string().nullable()).catch(null),
});

/** The model turns the question into filters (JSON); the server runs them with the viewer's own scope. Falls back to a local parser. */
export async function parseQuery(q: string, target: "incidents" | "audit", actor: AiActor, knownActions: string[] = []): Promise<{ f: SearchFilters; ai: boolean }> {
  const clean = maskPii(q).slice(0, 300);
  const out = await runAi("nlSearch", actor, clean.length, (p) => p.text({
    task: `search:${target}`,
    system: "You convert a control-room search request into JSON filters. Answer with one JSON object only.",
    prompt: target === "incidents"
      ? `Keys: triggers (array from ${ALL_TRIGGERS.join(", ")}), severity (array of low, medium, high), status (array of open, acknowledged, confirmed, false_alarm, closed), sinceDays (number or null), near (a town or park name or null), operator (company name or null), text (other keywords or null).\n<input>${clean}</input>`
      : `Keys: actions (array, choose from: ${knownActions.slice(0, 80).join(", ")}), actor (username or null), sinceDays (number or null), text (other keywords or null).\n<input>${clean}</input>`,
    maxTokens: 200, temperature: 0,
  }));
  if (out.ok) {
    const p = Filters.safeParse(extractJson(out.value) ?? {});
    if (p.success) return { f: { target, ...p.data, actions: p.data.actions.filter((a) => !knownActions.length || knownActions.includes(a)) }, ai: true };
  }
  return { f: heuristicSearch(q, target), ai: false };
}

/** Town, then park (fuzzy, embeddings when on), to coordinates. */
async function placeFor(name: string, actor: AiActor): Promise<{ label: string; at: [number, number] } | null> {
  const town = TOWNS.map((t) => ({ t, s: nameSimilarity(name, t.name) })).sort((a, b) => b.s - a.s)[0];
  if (town && town.s >= 0.75) return { label: `${town.t.name}, ${town.t.state}`, at: town.t.at as [number, number] };
  const [parks] = await matchNames("park", [name], actor, { limit: 1, min: 0.55 });
  if (parks?.[0]) {
    const [p] = await db.select().from(schema.parks).where(eq(schema.parks.id, parks[0].id));
    if (p) return { label: parks[0].label, at: [p.lon, p.lat] };
  }
  return town && town.s >= 0.55 ? { label: `${town.t.name}, ${town.t.state}`, at: town.t.at as [number, number] } : null;
}

export async function searchIncidents(v: Viewer, q: string, actor: AiActor) {
  const { f, ai } = await parseQuery(q, "incidents", actor);
  const { scopeFor } = await import("@/lib/live");
  const scope = await scopeFor(v);
  const conds = [];
  if (!scope.all) {
    const ors = [];
    if (scope.tenantIds.length) ors.push(inArray(schema.incidents.tenantId, scope.tenantIds));
    if (scope.incidentIds.length) ors.push(inArray(schema.incidents.id, scope.incidentIds));
    if (!ors.length) return { f, ai, place: null, operatorLabel: null, rows: [] };
    conds.push(or(...ors)!);
  }
  if (f.triggers.length) conds.push(inArray(schema.incidents.trigger, f.triggers as Trigger[]));
  if (f.severity.length) conds.push(inArray(schema.incidents.severity, f.severity as ("low" | "medium" | "high")[]));
  if (f.status.length) conds.push(inArray(schema.incidents.status, f.status as ("open" | "closed")[]));
  if (f.sinceDays) conds.push(gte(schema.incidents.createdAt, new Date(Date.now() - f.sinceDays * 86_400_000)));
  let operatorLabel: string | null = null;
  if (f.operator) {
    const [ops] = await matchNames("operator", [f.operator], actor, { limit: 3, min: 0.5 });
    if (ops?.length) { conds.push(inArray(schema.incidents.tenantId, ops.map((o) => o.id))); operatorLabel = ops.map((o) => o.name).join(", "); }
  }
  if (f.text) conds.push(ilike(schema.incidents.description, `%${f.text.replace(/[%_]/g, "")}%`));
  const place = f.near ? await placeFor(f.near, actor) : null;
  const rows = await db.select({ i: schema.incidents, plate: schema.vehicles.plate, operator: schema.tenants.name, code: schema.trips.code })
    .from(schema.incidents).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.incidents.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.incidents.tenantId))
    .leftJoin(schema.trips, eq(schema.trips.id, schema.incidents.tripId)).where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.incidents.createdAt)).limit(place ? 500 : 100);
  const within = place ? rows.map((r) => ({ r, km: r.i.lat != null && r.i.lon != null ? haversineM(place.at, [r.i.lon, r.i.lat]) / 1000 : Infinity })).filter((x) => x.km <= 60).sort((a, b) => a.km - b.km) : rows.map((r) => ({ r, km: null as number | null }));
  return {
    f, ai, place: place?.label ?? null, operatorLabel,
    rows: within.slice(0, 100).map(({ r, km }) => ({ id: r.i.id, label: TRIGGER_LABEL[r.i.trigger as Trigger] ?? r.i.trigger, severity: r.i.severity, status: r.i.status, at: r.i.createdAt, plate: r.plate, operator: r.operator, code: r.code, km })),
  };
}

export async function searchAudit(q: string, actor: AiActor) {
  const known = (await db.execute<{ action: string }>(sql`select distinct action from audit_log order by action limit 200`)).map((r) => r.action);
  const { f, ai } = await parseQuery(q, "audit", actor, known);
  // Map loose action words to known actions by similarity as well (e.g. "manifest views" → manifest_view).
  const words = (f.text ?? "") + " " + q;
  const extra = known.filter((a) => words.toLowerCase().split(/\W+/).some((w) => w.length > 3 && nameSimilarity(w, a.replace(/_/g, " ")) > 0.72));
  const actions = [...new Set([...f.actions, ...(f.actions.length ? [] : extra)])];
  const conds = [];
  if (actions.length) conds.push(inArray(schema.auditLog.action, actions));
  if (f.sinceDays) conds.push(gte(schema.auditLog.at, new Date(Date.now() - f.sinceDays * 86_400_000)));
  if (f.actor) {
    const us = await db.select({ id: schema.users.id, username: schema.users.username, name: schema.users.displayName }).from(schema.users).limit(2000);
    const hits = us.map((u) => ({ u, s: Math.max(nameSimilarity(f.actor!, u.username), nameSimilarity(f.actor!, u.name)) })).filter((x) => x.s >= 0.6).sort((a, b) => b.s - a.s).slice(0, 5);
    conds.push(hits.length ? inArray(schema.auditLog.actorUserId, hits.map((h) => h.u.id)) : sql`false`);
  }
  const rows = await db.select({ a: schema.auditLog, username: schema.users.username }).from(schema.auditLog).leftJoin(schema.users, eq(schema.users.id, schema.auditLog.actorUserId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.auditLog.at)).limit(200);
  return { f: { ...f, actions }, ai, rows };
}
