/**
 * Drill-down: every number that stands for items links to the list of those items.
 * `drillHref` builds the URL, `cleanFilters` is the one place filter values are validated (shared by the page and the tests),
 * so a hand-edited URL can only ever narrow a list the viewer is already allowed to see.
 */
export type DrillKind = "trips" | "incidents" | "vehicles" | "drivers" | "parks" | "routes" | "compliance" | "fares" | "zone_events";
export const DRILL_KINDS: readonly DrillKind[] = ["trips", "incidents", "vehicles", "drivers", "parks", "routes", "compliance", "fares", "zone_events"] as const;
export const isDrillKind = (x: unknown): x is DrillKind => typeof x === "string" && (DRILL_KINDS as readonly string[]).includes(x);

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ymd = (s: string) => YMD.test(s) && !Number.isNaN(Date.parse(s));

export const TRIP_STATUSES = ["scheduled", "boarding", "departed", "arrived", "cancelled"] as const;
export const INCIDENT_STATUSES = ["open", "acknowledged", "confirmed", "false_alarm", "closed"] as const;
export const COMPLIANCE_KINDS = ["insurance", "roadworthiness", "licence", "nin"] as const;

type Rule = (raw: string) => string | null;
const csvOf = (allowed: readonly string[]): Rule => (raw) => { const v = raw.split(",").map((s) => s.trim()).filter((s) => allowed.includes(s)); return v.length ? [...new Set(v)].join(",") : null; };
const oneOf = (allowed: readonly string[]): Rule => (raw) => (allowed.includes(raw) ? raw : null);
const date: Rule = (raw) => (ymd(raw) ? raw : null);
const uuid: Rule = (raw) => (UUID.test(raw) ? raw.toLowerCase() : null);
const flag: Rule = (raw) => (raw === "1" ? "1" : null);
const text: Rule = (raw) => { const t = raw.trim().slice(0, 80); return t || null; };

const RULES: Record<DrillKind, Record<string, Rule>> = {
  trips: { status: csvOf(TRIP_STATUSES), from: date, to: date, operator: uuid, route: uuid, vehicle: uuid, departed: flag, arrived: flag, onTime: flag, late: flag, delayed: flag, scheduled: flag, boarded: flag, revenue: flag, park: uuid },
  incidents: { status: csvOf(INCIDENT_STATUSES), from: date, to: date, operator: uuid, trigger: text, severity: oneOf(["low", "medium", "high"]), escalated: flag, ackMissed: flag, confirmed: flag, town: text, state: text, trip: uuid },
  vehicles: { operator: uuid, fleet: oneOf(["active", "maintenance", "decommissioned"]), expired: oneOf(["insurance", "roadworthiness"]), kind: oneOf(["bus", "minibus", "coach", "car", "truck"]), retired: flag },
  drivers: { operator: uuid, nin: oneOf(["unverified"]), licence: oneOf(["expired"]), retired: flag },
  parks: { zone: text, operator: uuid, state: text, retired: flag },
  routes: { operator: uuid, retired: flag },
  compliance: { kind: oneOf(COMPLIANCE_KINDS), operator: uuid },
  fares: { operator: uuid, from: date, to: date, channel: oneOf(["online", "cash"]), status: oneOf(["pending", "settled"]), settlement: uuid },
  zone_events: { geofence: uuid, vehicle: uuid, trip: uuid, operator: uuid, event: oneOf(["enter", "exit", "dwell", "depart"]), type: oneOf(["geofence", "advisory", "corridor", "park"]), from: date, to: date },
};

export type DrillFilters = Record<string, string>;
/** Keeps only the filters this kind knows, each with a valid value. Everything else is dropped. */
export function cleanFilters(kind: DrillKind, raw: Record<string, unknown> | URLSearchParams | undefined | null): DrillFilters {
  const get = (k: string): string | undefined => {
    if (!raw) return undefined;
    const v = raw instanceof URLSearchParams ? raw.get(k) : (raw as Record<string, unknown>)[k];
    const s = Array.isArray(v) ? v[0] : v;
    return typeof s === "string" ? s : typeof s === "number" ? String(s) : undefined;
  };
  const out: DrillFilters = {};
  for (const [k, rule] of Object.entries(RULES[kind])) {
    const s = get(k);
    if (s == null || s === "") continue;
    const ok = rule(s);
    if (ok != null) out[k] = ok;
  }
  return out;
}

/** `/drill/trips?status=departed&from=2026-12-01`. Values are validated again on the server. */
export function drillHref(kind: DrillKind, filters: Record<string, string | number | boolean | null | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v != null && v !== false && v !== "") q.set(k, v === true ? "1" : String(v));
  const s = q.toString();
  return `/drill/${kind}${s ? `?${s}` : ""}`;
}
