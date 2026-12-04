/**
 * Read-only data tools the staff assistant may call. The model only picks a tool name and simple arguments; the SQL here is
 * fixed and every tool applies the same access rules and tenant scoping as the page that shows the same data
 * (scopeFor for live/control data, financeScope for money, adminTenantIds/memberships for organisations).
 * Results carry no personal data: no passenger names or phones, no manifests, no free-text descriptions.
 */
import { and, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { canManageAdvisories, canManageParks, isCentral, tenantIdsWith } from "@/lib/permissions";
import { canUseControlRoom } from "@/lib/nav";
import { financeScope } from "@/lib/financeScope";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import { matchState, resolveRegion, STATE_LABEL } from "@/lib/ngGeo";
import type { Period, ToolArgs, ToolName } from "./copilotShared";
import type { Trigger } from "@/lib/rules";

export type ToolResult = {
  tool: ToolName; title: string; summary: string; total: number;
  columns: string[]; rows: (string | number)[][]; rowLinks?: (string | null)[]; link?: { href: string; label: string } | null;
};
export type ToolDef = { name: ToolName; label: string; describe: string; args: string; owner: string; allowed: (v: Viewer) => boolean };

const has = (v: Viewer, ...roles: string[]) => v.memberships.some((m) => roles.includes(m.role));
const OPS_ROLES = ["owner_admin", "control_operator", "park_clerk"] as const;
const departuresAccess = (v: Viewer) => v.isSuperAdmin || has(v, "park_clerk", "owner_admin", "control_operator", "central_operator");
const fleetAccess = (v: Viewer) => v.isSuperAdmin || isCentral(v) || has(v, "owner_admin", "control_operator");

export const TOOLS: Record<ToolName, ToolDef> = {
  count_operators: { name: "count_operators", label: "Operators", describe: "Count and list transport operators (companies, parks, fleets), optionally by region: a state, a geopolitical zone, or 'north'/'south'.", args: "{ region?: string }", owner: "the platform super admin", allowed: (v) => v.isSuperAdmin || isCentral(v) || has(v, "owner_admin", "control_operator", "park_clerk") },
  delayed_trips: { name: "delayed_trips", label: "Delayed trips", describe: "Trips marked delayed or that left/are leaving more than 15 minutes after the scheduled time.", args: "{ period?: 'today'|'yesterday'|'week'|'month' }", owner: "your operator admin or control room", allowed: departuresAccess },
  list_incidents: { name: "list_incidents", label: "Incidents", describe: "Incidents (alarms) with type, severity, status, operator and vehicle plate.", args: "{ period?: 'today'|'yesterday'|'week'|'month', status?: 'open'|'closed'|'all' }", owner: "your control room supervisor or operator admin", allowed: (v) => canUseControlRoom(v) },
  list_vehicles: { name: "list_vehicles", label: "Vehicles", describe: "Active vehicles with plate, operator, model, fleet status and insurance expiry.", args: "{}", owner: "your operator admin", allowed: fleetAccess },
  list_parks: { name: "list_parks", label: "Motor parks", describe: "Motor parks (shared and your operators'), optionally by region.", args: "{ region?: string }", owner: "your operator admin", allowed: (v) => canManageParks(v) || canUseControlRoom(v) || has(v, "park_clerk", "park_manager") },
  list_routes: { name: "list_routes", label: "Routes", describe: "Active routes with origin, destination, operator and expected minutes.", args: "{}", owner: "your operator admin", allowed: fleetAccess },
  departures_today: { name: "departures_today", label: "Today's departures", describe: "Today's trips (scheduled, boarding, departed) with time, route, plate and status.", args: "{}", owner: "your park clerk or operator admin", allowed: departuresAccess },
  list_settlements: { name: "list_settlements", label: "Settlements", describe: "Daily settlement statements: fares, net payout and status.", args: "{ period?: 'today'|'yesterday'|'week'|'month' }", owner: "your finance team or the super admin", allowed: (v) => financeScope(v) !== undefined },
  list_advisories: { name: "list_advisories", label: "Advisories", describe: "Active road advisories (roadblocks, floods, closures, security).", args: "{}", owner: "the central room", allowed: (v) => v.isSuperAdmin || v.memberships.some((m) => m.role !== "driver") },
};

export const toolsFor = (v: Viewer) => (Object.values(TOOLS) as ToolDef[]).filter((t) => t.allowed(v));

/** Tenants this viewer's live and fleet data is limited to (null = every tenant). Same rule as scopeFor in lib/live. */
export const dataTenantIds = (v: Viewer): string[] | null => (v.isSuperAdmin || isCentral(v) ? null : tenantIdsWith(v, [...OPS_ROLES]));

const DAY = 86_400_000;
/** [start, end) of a period in Lagos time (UTC+1). */
export function periodRange(p: Period = "week", now = new Date()): { from: Date; to: Date; label: string } {
  const lagosMidnight = new Date(Math.floor((now.getTime() + 3_600_000) / DAY) * DAY - 3_600_000);
  if (p === "today") return { from: lagosMidnight, to: new Date(lagosMidnight.getTime() + DAY), label: "today" };
  if (p === "yesterday") return { from: new Date(lagosMidnight.getTime() - DAY), to: lagosMidnight, label: "yesterday" };
  if (p === "month") return { from: new Date(lagosMidnight.getTime() - 29 * DAY), to: new Date(lagosMidnight.getTime() + DAY), label: "the last 30 days" };
  return { from: new Date(lagosMidnight.getTime() - 6 * DAY), to: new Date(lagosMidnight.getTime() + DAY), label: "the last 7 days" };
}
const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" }).format(d) : "–");
const naira = (kobo: number) => `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;
const inTenants = (col: SQL | Parameters<typeof inArray>[0], ids: string[] | null): SQL | undefined => (ids === null ? undefined : ids.length ? inArray(col as Parameters<typeof inArray>[0], ids) : sql`false`);

export async function runTool(v: Viewer, name: ToolName, args: ToolArgs = {}): Promise<ToolResult> {
  const def = TOOLS[name];
  if (!def || !def.allowed(v)) throw new Error("not_allowed");
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 15);
  switch (name) {
    case "count_operators": {
      const region = args.region ? resolveRegion(args.region) : null;
      if (args.region && !region) return { tool: name, title: "Operators", summary: `I don't recognise the region "${String(args.region).slice(0, 40)}". Try a state, a zone such as North-East, or "north"/"south".`, total: 0, columns: [], rows: [] };
      const ids = v.isSuperAdmin || isCentral(v) ? null : [...new Set(v.memberships.filter((m) => m.role !== "driver").map((m) => m.tenantId))];
      const rows = await db.select({ id: schema.tenants.id, name: schema.tenants.name, type: schema.tenants.type, state: schema.tenants.state, status: schema.tenants.status })
        .from(schema.tenants).where(and(sql`${schema.tenants.type} in ('company','park','fleet')`, inTenants(schema.tenants.id, ids))).orderBy(schema.tenants.name);
      const withState = rows.map((r) => ({ ...r, st: matchState(r.state).value }));
      const hit = region ? withState.filter((r) => r.st && region.states.includes(r.st)) : withState;
      const zoneNote = region ? ` in ${region.label}` : "";
      const own = ids !== null ? " (only organisations you belong to)" : "";
      const admin = v.isSuperAdmin || has(v, "owner_admin");
      return {
        tool: name, title: `Operators${zoneNote}`, total: hit.length,
        summary: `${hit.length} operator${hit.length === 1 ? "" : "s"}${zoneNote}${own}.${region && rows.length - withState.filter((r) => r.st).length ? ` ${rows.length - withState.filter((r) => r.st).length} have no recognised state and are not counted.` : ""}`,
        columns: ["Operator", "Type", "State", "Status"],
        rows: hit.slice(0, limit).map((r) => [r.name, r.type, r.st ? STATE_LABEL(r.st) : r.state ?? "–", r.status]),
        rowLinks: hit.slice(0, limit).map((r) => (admin ? `/admin/orgs/${r.id}` : null)),
        link: admin ? { href: "/admin/orgs", label: "Open Organisations" } : null,
      };
    }
    case "delayed_trips": {
      const { from, to, label } = periodRange(args.period ?? "today");
      const ids = dataTenantIds(v);
      const late = sql`(${schema.trips.delayedUntil} is not null or (${schema.trips.departedAt} is not null and ${schema.trips.departedAt} > ${schema.trips.scheduledAt} + interval '15 minutes')
        or (${schema.trips.status} in ('scheduled','boarding') and ${schema.trips.scheduledAt} < now() - interval '15 minutes'))`;
      const where = and(gte(schema.trips.scheduledAt, from), lt(schema.trips.scheduledAt, to), sql`${schema.trips.status} <> 'cancelled'`, late, inTenants(schema.trips.tenantId, ids));
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(where);
      const rows = await db.select({ t: schema.trips, route: schema.routes.name, plate: schema.vehicles.plate, op: schema.tenants.name }).from(schema.trips)
        .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
        .where(where).orderBy(desc(schema.trips.scheduledAt)).limit(limit);
      const mins = (t: typeof schema.trips.$inferSelect) => Math.max(0, Math.round(((t.departedAt ?? t.delayedUntil ?? new Date()).getTime() - t.scheduledAt.getTime()) / 60_000));
      return {
        tool: name, title: `Delayed trips, ${label}`, total: n, summary: `${n} delayed or late trip${n === 1 ? "" : "s"} ${label}${ids ? " for your operator" : ""}.`,
        columns: ["Trip", "Route", "Plate", "Scheduled", "Late by", "Status"],
        rows: rows.map(({ t, route, plate }) => [t.code, route, plate, fmt(t.scheduledAt), `${mins(t)} min`, t.delayedUntil && !t.departedAt ? "delayed" : t.status]),
        rowLinks: rows.map(() => "/departures?show=all"),
        link: { href: "/departures?show=all", label: "Open Departures" },
      };
    }
    case "list_incidents": {
      const { from, to, label } = periodRange(args.period ?? "week");
      // Same scope as the control room: own operators' incidents, plus incidents granted to the viewer's agency.
      const { scopeFor } = await import("@/lib/live");
      const scope = await scopeFor(v);
      const conds: (SQL | undefined)[] = [gte(schema.incidents.createdAt, from), lt(schema.incidents.createdAt, to)];
      if (!scope.all) {
        const ors: SQL[] = [];
        if (scope.tenantIds.length) ors.push(inArray(schema.incidents.tenantId, scope.tenantIds));
        if (scope.incidentIds.length) ors.push(inArray(schema.incidents.id, scope.incidentIds));
        conds.push(ors.length ? or(...ors) : sql`false`);
      }
      if (args.status === "open") conds.push(inArray(schema.incidents.status, ["open", "acknowledged", "confirmed"]));
      if (args.status === "closed") conds.push(inArray(schema.incidents.status, ["closed", "false_alarm"]));
      const where = and(...conds);
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.incidents).where(where);
      const rows = await db.select({ i: schema.incidents, plate: schema.vehicles.plate, op: schema.tenants.name }).from(schema.incidents)
        .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.incidents.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.incidents.tenantId))
        .where(where).orderBy(desc(schema.incidents.createdAt)).limit(limit);
      const st = args.status && args.status !== "all" ? `${args.status} ` : "";
      return {
        tool: name, title: `Incidents, ${label}`, total: n, summary: `${n} ${st}incident${n === 1 ? "" : "s"} ${label} that your account can see.`,
        columns: ["Ref", "Type", "Severity", "Status", "Operator", "Plate", "Raised"],
        rows: rows.map(({ i, plate, op }) => [i.id.slice(0, 8), TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger, i.severity, i.status.replace("_", " "), op, plate, fmt(i.createdAt)]),
        rowLinks: rows.map(({ i }) => `/incidents/${i.id}`),
        link: { href: "/control#live-trips", label: "Open the control room" },
      };
    }
    case "list_vehicles": {
      const ids = dataTenantIds(v);
      const where = and(eq(schema.vehicles.active, true), inTenants(schema.vehicles.tenantId, ids));
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.vehicles).where(where);
      const rows = await db.select({ x: schema.vehicles, op: schema.tenants.name }).from(schema.vehicles).innerJoin(schema.tenants, eq(schema.tenants.id, schema.vehicles.tenantId)).where(where).orderBy(schema.vehicles.plate).limit(limit);
      const fleet = v.isSuperAdmin || has(v, "owner_admin");
      return { tool: name, title: "Vehicles", total: n, summary: `${n} active vehicle${n === 1 ? "" : "s"}${ids ? " in your operator" + (ids.length > 1 ? "s" : "") : ""}.`, columns: ["Plate", "Operator", "Model", "Status", "Insurance to"], rows: rows.map(({ x, op }) => [x.plate, op, x.model ?? x.kind, x.fleetStatus, x.insuranceExpires ?? "–"]), link: fleet ? { href: "/console#vehicles-and-trackers", label: "Open Fleet & routes" } : null };
    }
    case "list_parks": {
      const region = args.region ? resolveRegion(args.region) : null;
      const ids = dataTenantIds(v);
      const rows = await db.select({ id: schema.parks.id, name: schema.parks.name, state: schema.parks.state, lga: schema.parks.lga, tenantId: schema.parks.tenantId }).from(schema.parks)
        .where(and(eq(schema.parks.active, true), ids === null ? undefined : ids.length ? or(isNull(schema.parks.tenantId), inArray(schema.parks.tenantId, ids)) : isNull(schema.parks.tenantId))).orderBy(schema.parks.name);
      const hit = region ? rows.filter((r) => { const s = matchState(r.state).value; return s && region.states.includes(s); }) : rows;
      return { tool: name, title: `Motor parks${region ? ` in ${region.label}` : ""}`, total: hit.length, summary: `${hit.length} motor park${hit.length === 1 ? "" : "s"}${region ? ` in ${region.label}` : ""}.`, columns: ["Park", "LGA", "State"], rows: hit.slice(0, limit).map((r) => [r.name, r.lga ?? "–", r.state ?? "–"]), link: canManageParks(v) ? { href: "/admin/parks", label: "Open Motor parks" } : null };
    }
    case "list_routes": {
      const ids = dataTenantIds(v);
      const where = and(eq(schema.routes.active, true), inTenants(schema.routes.tenantId, ids));
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.routes).where(where);
      const rows = await db.select({ r: schema.routes, op: schema.tenants.name }).from(schema.routes).innerJoin(schema.tenants, eq(schema.tenants.id, schema.routes.tenantId)).where(where).orderBy(schema.routes.name).limit(limit);
      return { tool: name, title: "Routes", total: n, summary: `${n} active route${n === 1 ? "" : "s"}.`, columns: ["Route", "From", "To", "Operator", "Minutes"], rows: rows.map(({ r, op }) => [r.name, r.origin, r.destination, op, r.expectedMinutes]), link: v.isSuperAdmin || has(v, "owner_admin") ? { href: "/console#routes", label: "Open Fleet & routes" } : null };
    }
    case "departures_today": {
      const { from, to } = periodRange("today");
      const ids = dataTenantIds(v);
      const where = and(gte(schema.trips.scheduledAt, from), lt(schema.trips.scheduledAt, to), inArray(schema.trips.status, ["scheduled", "boarding", "departed"]), inTenants(schema.trips.tenantId, ids));
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(where);
      const rows = await db.select({ t: schema.trips, route: schema.routes.name, plate: schema.vehicles.plate }).from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).where(where).orderBy(schema.trips.scheduledAt).limit(limit);
      return { tool: name, title: "Today's departures", total: n, summary: `${n} departure${n === 1 ? "" : "s"} today.`, columns: ["Time", "Trip", "Route", "Plate", "Status"], rows: rows.map(({ t, route, plate }) => [fmt(t.scheduledAt), t.code, route, plate, t.delayedUntil && t.status !== "departed" ? "delayed" : t.status]), link: { href: "/departures", label: "Open Departures" } };
    }
    case "list_settlements": {
      const scope = financeScope(v);
      if (scope === undefined) throw new Error("not_allowed");
      const { from, to, label } = periodRange(args.period ?? "week");
      const d = (x: Date) => new Date(x.getTime() + 3_600_000).toISOString().slice(0, 10);
      const where = and(gte(schema.settlements.serviceDate, d(from)), lt(schema.settlements.serviceDate, d(to)), inTenants(schema.settlements.tenantId, scope));
      const rows = await db.select({ s: schema.settlements, op: schema.tenants.name }).from(schema.settlements).innerJoin(schema.tenants, eq(schema.tenants.id, schema.settlements.tenantId)).where(where).orderBy(desc(schema.settlements.serviceDate)).limit(limit);
      const [{ n, net }] = await db.select({ n: sql<number>`count(*)::int`, net: sql<number>`coalesce(sum(${schema.settlements.netPayoutKobo}),0)::bigint` }).from(schema.settlements).where(where);
      return { tool: name, title: `Settlements, ${label}`, total: n, summary: `${n} daily statement${n === 1 ? "" : "s"} ${label}, net payout ${naira(Number(net))}.`, columns: ["Day", "Operator", "Fares", "Net payout", "Status"], rows: rows.map(({ s, op }) => [s.serviceDate, op, s.fares, naira(s.netPayoutKobo), s.status]), link: { href: "/finance#daily-statements", label: "Open Finance" } };
    }
    case "list_advisories": {
      const all = canManageAdvisories(v);
      const where = and(eq(schema.advisories.active, true), or(isNull(schema.advisories.expiresAt), gte(schema.advisories.expiresAt, new Date())), all ? undefined : eq(schema.advisories.isPublic, true));
      const rows = await db.select().from(schema.advisories).where(where).orderBy(desc(schema.advisories.startsAt)).limit(limit);
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.advisories).where(where);
      return { tool: name, title: "Active advisories", total: n, summary: `${n} active advisor${n === 1 ? "y" : "ies"}.`, columns: ["Advisory", "Kind", "Severity", "Area"], rows: rows.map((a) => [a.title, a.kind, a.severity, a.area ?? "–"]), link: all ? { href: "/admin/corridors", label: "Open Risk zones & advisories" } : { href: "/", label: "Open the live map" } };
    }
  }
}
