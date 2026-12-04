/**
 * The assistant's analytics vocabulary (pure, no database). The model never writes SQL: it picks an entity, one measure,
 * an optional grouping, a period and simple filters from this whitelist, and metricsQuery.ts turns that into fixed SQL with
 * the viewer's own tenant scope. This file also holds the local question router (used by the mock provider, as a guard when
 * the model picks a list tool for an analytical question, and as the fallback when the model is unavailable) and the
 * deterministic answer writer (direct answer first, then a short breakdown).
 */
import { z } from "zod";
import { resolveRegion } from "@/lib/ngGeo";
import type { Area } from "@/lib/area/geometry";

export const ENTITIES = ["vehicles", "drivers", "routes", "operators", "parks", "trips", "incidents", "settlements", "private_trips", "landmarks", "ambulance_jobs", "ambulance_providers", "zone_events"] as const;
export type Entity = (typeof ENTITIES)[number];
export const PERIODS = ["today", "yesterday", "week", "month", "quarter", "year", "all"] as const;
export type MPeriod = (typeof PERIODS)[number];
export type Fmt = "int" | "naira" | "pct" | "min" | "num";

export type MeasureDef = { label: string; fmt: Fmt; additive: boolean; hi: string; lo: string; unit?: string };
export type DimDef = { label: string; time?: boolean };
export type EntityDef = { label: string; timed: boolean; measures: Record<string, MeasureDef>; dims: Record<string, DimDef>; filters: string[]; describe: string };

const count = (noun: string, hi = `the most ${noun}`, lo = `the fewest ${noun}`): MeasureDef => ({ label: noun, fmt: "int", additive: true, hi, lo, unit: noun });
const TIME: Record<string, DimDef> = { day: { label: "Day", time: true }, week: { label: "Week", time: true }, month: { label: "Month", time: true }, hour: { label: "Hour of day", time: true }, weekday: { label: "Day of week", time: true } };
const OP = { operator: { label: "Operator" } };
const GEO = { state: { label: "State" }, zone: { label: "Zone" } };

export const CATALOG: Record<Entity, EntityDef> = {
  vehicles: {
    label: "Vehicles", timed: false, describe: "active vehicles (fleet)",
    measures: { count: count("vehicles", "the largest fleet", "the smallest fleet"), seats: count("seats", "the most seats", "the fewest seats"), avg_seats: { label: "average seats per vehicle", fmt: "num", additive: false, hi: "the highest average seats", lo: "the lowest average seats", unit: "seats" } },
    dims: { ...OP, kind: { label: "Vehicle type" }, status: { label: "Fleet status" }, model: { label: "Model" }, year: { label: "Year" }, insurance: { label: "Insurance" }, roadworthiness: { label: "Roadworthiness" }, ...GEO },
    filters: ["operator", "status", "kind", "region"],
  },
  drivers: {
    label: "Drivers", timed: false, describe: "registered drivers (no names)",
    measures: { count: count("drivers") },
    dims: { ...OP, licence: { label: "Licence" }, nin: { label: "NIN check" }, ...GEO },
    filters: ["operator", "region"],
  },
  routes: {
    label: "Routes", timed: false, describe: "active routes",
    measures: { count: count("routes"), avg_minutes: { label: "average expected minutes", fmt: "min", additive: false, hi: "the longest average journey", lo: "the shortest average journey" }, avg_fare: { label: "average standard fare", fmt: "naira", additive: false, hi: "the highest average fare", lo: "the lowest average fare" } },
    dims: { ...OP, origin: { label: "Origin" }, destination: { label: "Destination" } },
    filters: ["operator", "region"],
  },
  operators: {
    label: "Operators", timed: false, describe: "transport operators (companies, fleets, park authorities)",
    measures: { count: count("operators") },
    dims: { type: { label: "Type" }, status: { label: "Status" }, ...GEO },
    filters: ["status", "region"],
  },
  parks: {
    label: "Motor parks", timed: false, describe: "active motor parks",
    measures: { count: count("motor parks") },
    dims: { ...GEO, lga: { label: "LGA" } },
    filters: ["region"],
  },
  trips: {
    label: "Trips", timed: true, describe: "trips/departures with passengers, delays and on-time rate",
    measures: {
      count: count("trips"), departed: count("departed trips"), completed: count("completed trips"), cancelled: count("cancelled trips"), delayed: count("delayed trips"),
      on_time_rate: { label: "on-time departure rate", fmt: "pct", additive: false, hi: "the best on-time rate", lo: "the worst on-time rate" },
      avg_delay_min: { label: "average departure delay", fmt: "min", additive: false, hi: "the longest average delay", lo: "the shortest average delay" },
      passengers: count("passengers"),
      load_factor: { label: "average load (seats filled)", fmt: "pct", additive: false, hi: "the fullest buses", lo: "the emptiest buses" },
    },
    dims: { ...OP, route: { label: "Route" }, origin: { label: "Origin" }, destination: { label: "Destination" }, vehicle: { label: "Vehicle" }, status: { label: "Status" }, ...GEO, ...TIME },
    filters: ["operator", "route", "status", "vehicle", "region"],
  },
  incidents: {
    label: "Incidents", timed: true, describe: "incidents/alarms with type, severity and response times",
    measures: {
      count: count("incidents"), open: count("open incidents"), high_severity: count("high-severity incidents"),
      false_alarm_rate: { label: "false-alarm rate", fmt: "pct", additive: false, hi: "the highest false-alarm rate", lo: "the lowest false-alarm rate" },
      avg_ack_min: { label: "average time to acknowledge", fmt: "min", additive: false, hi: "the slowest acknowledgement", lo: "the fastest acknowledgement" },
      avg_close_min: { label: "average time to close", fmt: "min", additive: false, hi: "the slowest resolution", lo: "the fastest resolution" },
    },
    dims: { type: { label: "Type" }, severity: { label: "Severity" }, status: { label: "Status" }, ...OP, route: { label: "Route" }, vehicle: { label: "Vehicle" }, ...GEO, ...TIME },
    filters: ["operator", "route", "status", "type", "severity", "vehicle", "region"],
  },
  settlements: {
    label: "Finance", timed: true, describe: "daily settlement statements (money in naira)",
    measures: {
      gross: { label: "gross takings", fmt: "naira", additive: true, hi: "the highest takings", lo: "the lowest takings" },
      online_gross: { label: "online takings", fmt: "naira", additive: true, hi: "the highest online takings", lo: "the lowest online takings" },
      cash_gross: { label: "cash takings", fmt: "naira", additive: true, hi: "the highest cash takings", lo: "the lowest cash takings" },
      fees: { label: "platform fees", fmt: "naira", additive: true, hi: "the highest fees", lo: "the lowest fees" },
      net_payout: { label: "net payout", fmt: "naira", additive: true, hi: "the highest net payout", lo: "the lowest net payout" },
      fares: count("fares (tickets)", "the most tickets", "the fewest tickets"),
    },
    dims: { ...OP, status: { label: "Status" }, day: { label: "Day", time: true }, week: { label: "Week", time: true }, month: { label: "Month", time: true } },
    filters: ["operator", "status"],
  },
  private_trips: {
    label: "Private trips", timed: true, describe: "private interstate trips in travellers' own cars (no names or phones)",
    measures: { count: count("private trips"), active: count("active private trips"), completed: count("completed private trips"), overdue: count("overdue private trips"), with_incident: count("private trips with an incident") },
    dims: { origin: { label: "Origin state" }, destination: { label: "Destination state" }, status: { label: "Status" }, ...TIME },
    filters: ["status", "region"],
  },
  landmarks: {
    label: "Landmarks", timed: false, describe: "nearest-help landmarks: police, FRSC, hospitals and health centres, fuel, motor parks, government, schools, places of worship; with the review queue",
    measures: { count: count("landmarks"), pending: count("landmarks pending review", "the most pending reviews", "the fewest pending reviews"), approved: count("approved landmarks"), rejected: count("rejected landmarks"), verified: count("verified landmarks") },
    dims: { kind: { label: "Kind" }, review: { label: "Review status" }, source: { label: "Source" }, ...GEO },
    filters: ["kind", "status", "region"],
  },
  ambulance_jobs: {
    label: "Ambulance requests", timed: true, describe: "ambulance requests sent from incidents, with acceptance and response times",
    measures: {
      count: count("ambulance requests"), open: count("open ambulance requests"), accepted: count("accepted ambulance requests"), declined: count("declined ambulance requests"), done: count("completed ambulance requests"),
      accept_rate: { label: "acceptance rate", fmt: "pct", additive: false, hi: "the highest acceptance rate", lo: "the lowest acceptance rate" },
      avg_accept_min: { label: "average time to accept", fmt: "min", additive: false, hi: "the slowest acceptance", lo: "the fastest acceptance" },
    },
    dims: { provider: { label: "Ambulance service" }, status: { label: "Status" }, ...GEO, ...TIME },
    filters: ["status", "region"],
  },
  ambulance_providers: {
    label: "Ambulance services", timed: false, describe: "ambulance services that applied or were verified (private and government)",
    measures: { count: count("ambulance services"), units: count("ambulance units", "the most units", "the fewest units"), available: count("available ambulance services") },
    dims: { status: { label: "Status" }, type: { label: "Type" }, ...GEO },
    filters: ["status", "kind", "region"],
  },
  zone_events: {
    label: "Zone events", timed: true, describe: "geofence and advisory-zone events: vehicles entering, leaving or staying in zones, driver warnings and automatic park departures (no names)",
    measures: {
      count: count("zone events"), enters: count("zone entries", "the most zone entries", "the fewest zone entries"), exits: count("zone exits"), dwells: count("long stays in a zone"),
      alarms: count("geofence alarms", "the most alarms", "the fewest alarms"), warnings: count("driver zone warnings", "the most warnings", "the fewest warnings"), auto_departures: count("automatic departures"),
    },
    dims: { geofence: { label: "Zone" }, kind: { label: "Zone type" }, event: { label: "Event" }, outcome: { label: "Outcome" }, source: { label: "Zone source" }, ...OP, vehicle: { label: "Vehicle" }, ...TIME },
    filters: ["operator", "vehicle", "kind", "region"],
  },
};

const DIM_ALIAS: Record<string, string> = {
  company: "operator", companies: "operator", operators: "operator", tenant: "operator", organisation: "operator", transporter: "operator",
  trigger: "type", kind_of_incident: "type", category: "type", plate: "vehicle", bus: "vehicle", vehicles: "vehicle",
  daily: "day", date: "day", service: "provider", ambulance: "provider", review_status: "review", provider_type: "type", weekly: "week", monthly: "month", hourly: "hour", dow: "weekday", day_of_week: "weekday",
  license: "licence", geopolitical_zone: "zone", region: "zone", routes: "route", vehicle_type: "kind", type_of_vehicle: "kind",
};
const MEASURE_ALIAS: Record<string, string> = { total: "count", number: "count", vehicles: "count", trips: "count", incidents: "count", fleet: "count", fleet_size: "count", ontime: "on_time_rate", on_time: "on_time_rate", delay: "avg_delay_min", revenue: "gross", takings: "gross", payout: "net_payout", pax: "passengers" };
const ENTITY_ALIAS: Record<string, Entity> = { vehicle: "vehicles", fleet: "vehicles", buses: "vehicles", driver: "drivers", route: "routes", operator: "operators", companies: "operators", park: "parks", motor_parks: "parks", trip: "trips", departures: "trips", passengers: "trips", incident: "incidents", alarms: "incidents", finance: "settlements", settlement: "settlements", revenue: "settlements", private_trip: "private_trips", private: "private_trips", landmark: "landmarks", hospitals: "landmarks", facilities: "landmarks", ambulance: "ambulance_jobs", ambulances: "ambulance_jobs", dispatches: "ambulance_jobs", ambulance_requests: "ambulance_jobs", ambulance_services: "ambulance_providers", providers: "ambulance_providers", zone_event: "zone_events", geofence: "zone_events", geofences: "zone_events", geofence_events: "zone_events", zones: "zone_events", zone_history: "zone_events" };

const str = z.string().trim().max(60);
export const MetricSpecSchema = z.object({
  entity: z.string(),
  measure: z.string().optional(),
  groupBy: z.string().nullable().optional(),
  period: z.string().optional(),
  order: z.enum(["desc", "asc"]).optional().catch(undefined),
  limit: z.coerce.number().int().optional().catch(undefined),
  compare: z.boolean().optional().catch(undefined),
  top: z.boolean().optional().catch(undefined),
  filters: z.object({ operator: str, route: str, status: str, type: str, severity: str, region: str, kind: str, vehicle: str }).partial().optional().catch(undefined),
});
export type MetricSpec = { entity: Entity; measure: string; groupBy?: string; period?: MPeriod; order: "desc" | "asc"; limit: number; compare?: boolean; top?: boolean; filters: Partial<Record<"operator" | "route" | "status" | "type" | "severity" | "region" | "kind" | "vehicle", string>>
  /**
   * Geometry filter: a drawn map area (validated by normalizeArea). Never read from the model's arguments: the server
   * attaches it from the chat's area context, and metricsQuery turns it into fixed SQL with bound parameters.
   */
  area?: Area;
};

const key = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");

/** Validates and fills defaults; unknown measures, groupings or filters are rejected (never passed through). */
export function normalizeSpec(raw: unknown): { ok: true; spec: MetricSpec } | { ok: false; error: string } {
  const p = MetricSpecSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "bad_spec" };
  const r = p.data;
  const entity = ((ENTITIES as readonly string[]).includes(key(r.entity)) ? key(r.entity) : ENTITY_ALIAS[key(r.entity)]) as Entity | undefined;
  if (!entity) return { ok: false, error: `unknown entity ${String(r.entity).slice(0, 30)}` };
  const def = CATALOG[entity];
  let measure = key(r.measure || "count"); measure = def.measures[measure] ? measure : MEASURE_ALIAS[measure] ?? measure;
  if (!def.measures[measure]) measure = Object.keys(def.measures)[0]!;
  let groupBy = r.groupBy ? key(r.groupBy) : undefined; if (groupBy && !def.dims[groupBy]) groupBy = DIM_ALIAS[groupBy];
  if (r.groupBy && (!groupBy || !def.dims[groupBy])) return { ok: false, error: `cannot group ${entity} by ${String(r.groupBy).slice(0, 30)}` };
  const period = def.timed ? ((PERIODS as readonly string[]).includes(key(r.period)) ? (key(r.period) as MPeriod) : "month") : undefined;
  const filters: MetricSpec["filters"] = {};
  for (const [k, v] of Object.entries(r.filters ?? {})) if (v && def.filters.includes(k)) filters[k as keyof MetricSpec["filters"]] = v;
  const time = groupBy ? !!def.dims[groupBy]!.time : false;
  const limit = Math.min(Math.max(r.limit ?? (time ? 31 : 5), 1), time ? 53 : 20);
  return { ok: true, spec: { entity, measure, groupBy, period, order: r.order ?? "desc", limit, compare: r.compare, top: time && r.top ? true : undefined, filters } };
}

/** One line per entity for the model's system prompt (only the entities this viewer may query). */
export function catalogText(entities: Entity[]): string {
  return entities.map((e) => { const d = CATALOG[e]; return `${e} (${d.describe}): measures ${Object.keys(d.measures).join(", ")}; groupBy ${Object.keys(d.dims).join(", ")}; filters ${d.filters.join(", ")}${d.timed ? "; period today|yesterday|week|month|quarter|year|all (default month = last 30 days)" : ""}`; }).join("\n");
}

/* ---------------------------------------------------------------- router ---------------------------------------------------------------- */

const RANK = /\b(most|least|highest|lowest|largest|biggest|smallest|fewest|top|bottom|best|worst|max(imum)?|min(imum)?|leading|busiest|quietest|rank(ing|ed)?|leaderboard)\b/;
const AGG = /\b(how many|how much|number of|count|total|sum|average|avg|mean|rate|percent(age)?|share|proportion|trend(s|ing)?|over time|per (day|week|month|operator|route|state)|by (operator|company|route|state|zone|type|day|week|month|severity|status|vehicle|kind|model|hour|origin|destination|insurance)|breakdown|break down|distribution|split|compare|comparison|statistics|stats|on[- ]time|grew|growth|increase|decrease)\b/;
/** True for questions that need a computed number, not a list ("how many", "which … most", "total", "average", "trend"). */
export function isAnalyticQuestion(q: string): boolean {
  const t = q.toLowerCase();
  if (/\b(where (do|can|is|are|should)|how (do|can|should) (i|we)|how to)\b/.test(t) && !/\bhow (many|much)\b/.test(t)) return false;
  return AGG.test(t) || (RANK.test(t) && /\b(which|what|who|whose|show|list|give|top|bottom|rank)\b/.test(t));
}

export function parseMPeriod(q: string): MPeriod | undefined {
  const t = q.toLowerCase();
  if (/\byesterday\b/.test(t)) return "yesterday";
  if (/\btoday\b|\bthis morning\b|\bso far today\b/.test(t)) return "today";
  if (/\b(all[- ]time|ever|since (the )?(start|launch|beginning)|overall history)\b/.test(t)) return "all";
  if (/\b(year|12 months|annual(ly)?)\b/.test(t)) return "year";
  if (/\b(quarter|3 months|three months|90 days)\b/.test(t)) return "quarter";
  if (/\b(month|30 days|4 weeks)\b/.test(t)) return "month";
  if (/\b(week|7 days|seven days)\b/.test(t)) return "week";
  return undefined;
}

const FIRST_WORD: Record<string, string> = { day: "day", days: "day", date: "day", week: "week", weeks: "week", month: "month", months: "month", hour: "hour", hours: "hour", time: "hour", weekday: "weekday" };
function groupIn(t: string, entity: Entity): string | undefined {
  const dims = CATALOG[entity].dims;
  const cand: [RegExp, string][] = [
    [/\b(vehicle |bus |transport )?(operators?|compan(y|ies)|transporters?|firms?)\b/, "operator"],
    [/\b(routes?|corridors?)\b/, "route"], [/\b(origins?|from where|departure (city|town))\b/, "origin"], [/\b(destinations?)\b/, "destination"],
    [/\b(zones?|geopolitical|regions?)\b/, "zone"], [/\bstates?\b/, "state"], [/\blgas?\b/, "lga"],
    [/\binsurance\b/, "insurance"], [/\broadworth\w*\b/, "roadworthiness"], [/\blicen[cs]es?\b/, "licence"], [/\bnin\b/, "nin"],
    [/\b(types?|kinds?|triggers?|categor(y|ies))\b/, entity === "vehicles" || entity === "landmarks" || entity === "zone_events" ? "kind" : "type"], [/\b(providers?|services?)\b/, "provider"], [/\breview( status)?\b/, "review"], [/\bsources?\b/, "source"], [/\bseverit(y|ies)\b/, "severity"], [/\bstatus(es)?\b/, "status"],
    [/\b(models?|makes?)\b/, "model"],
    [/\b(geofences?|zones?)\b/, "geofence"], [/\b(events?)\b/, "event"], [/\b(outcomes?|results?)\b/, "outcome"],
    [/\b(vehicles?|buses|bus|plates?)\b/, "vehicle"],
    [/\b(daily|each day|per day|by day|day by day|which day|what day|busiest day)\b/, "day"], [/\b(weekly|each week|per week|by week|which week)\b/, "week"], [/\b(monthly|each month|per month|by month|which month)\b/, "month"],
    [/\b(hour|time of day|what time)\b/, "hour"], [/\b(day of (the )?week|weekday|weekdays)\b/, "weekday"],
  ];
  // "by X", "per X", "which X", "top N X", "X with the most": the grouping noun is the one tied to those words.
  const tied = /\b(?:by|per|which|what|whose|each|top \d+|bottom \d+|top|bottom|across|among|busiest|quietest)\s+((?:[a-z]+\s){0,2}[a-z]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tied.exec(t))) {
    const phrase = m[1]!;
    if (/^day of\b/.test(phrase) && dims.weekday) return "weekday";
    const first = FIRST_WORD[phrase.split(" ")[0]!];
    if (first && dims[first]) return first;
    for (const [re, d] of cand) {
      if (!re.test(phrase) || !dims[d]) continue;
      if (d === "vehicle" && /\b(vehicle|bus|transport) (operators?|compan)/.test(phrase)) continue;
      return d;
    }
  }
  if (/\b(trend|over time|trending)\b/.test(t)) return "day";
  for (const [re, d] of cand) if (dims[d] && re.test(t) && ["day", "week", "month", "hour", "weekday"].includes(d)) return d;
  return undefined;
}

function entityIn(t: string): Entity | undefined {
  if (/\bambulances?\b/.test(t)) return /\b(providers?|services?|applications?|applied|onboard\w*|sign(ed)? ?ups?|verified|units?|crews?)\b/.test(t) && !/\b(requests?|jobs?|dispatch\w*|sent|accept\w*|declin\w*)\b/.test(t) ? "ambulance_providers" : "ambulance_jobs";
  if (/\bprivate (trips?|journeys?|travell?ers?|cars?|travel)\b|\b(own|personal) cars?\b/.test(t)) return "private_trips";
  if (/\b(landmarks?|hospitals?|health (facilit\w+|centres?|centers?)|clinics?|pharmac\w+|police stations?|fuel stations?|filling stations?|schools?|churche?s?|mosques?|government (houses?|offices?|secretariats?)|review queue|pending review|landmark review)\b/.test(t)) return "landmarks";
  if (/\b(geofenc\w*|zone (events?|entr(y|ies)|exits?|alerts?|warnings?|breach\w*|history)|no[- ]go zones?|restricted zones?|watch zones?|(enter\w*|left|leav\w*|inside) (a |the |any )?(no[- ]go |restricted |watch )?zones?|auto[- ]?depart\w*)\b/.test(t) && !/\bincidents?\b/.test(t)) return "zone_events";
  if (/\b(incidents?|alarms?|sos|panic|emergenc\w*|breakdowns?|accidents?|crash\w*|false alarms?|alerts?)\b/.test(t)) return "incidents";
  if (/\b(settlements?|payouts?|revenue|takings|earn\w*|income|money|naira|₦|fees?|gross|cash|statements?)\b/.test(t)) return "settlements";
  if (/\b(passengers?|travell?ers|people|pax|riders|load factor|seats? filled|occupancy)\b/.test(t)) return "trips";
  if (/\b(trips?|departures?|journeys?|on[- ]time|punctual\w*|delay\w*|late|cancell?ed|cancellations?)\b/.test(t)) return "trips";
  if (/\bdrivers?\b/.test(t)) return "drivers";
  if (/\b(fleets?|vehicles?|buses|bus|plates?|seats?|capacity|insurance|roadworth\w*)\b/.test(t)) return "vehicles";
  if (/\b(motor parks?|parks?)\b/.test(t)) return "parks";
  if (/\broutes?\b/.test(t)) return "routes";
  if (/\b(operators?|compan(y|ies)|transporters?|organisations?)\b/.test(t)) return "operators";
  return undefined;
}

function measureIn(t: string, e: Entity): string {
  if (e === "vehicles") return /\b(seats?|capacity)\b/.test(t) ? (/\baverage|avg|mean\b/.test(t) ? "avg_seats" : "seats") : "count";
  if (e === "routes") return /\b(fare|price|cost)\b/.test(t) ? "avg_fare" : /\b(minutes?|long|duration|journey time)\b/.test(t) && /\b(average|avg|mean|longest|shortest)\b/.test(t) ? "avg_minutes" : "count";
  if (e === "trips") {
    if (/\b(load factor|seats? filled|occupancy|full(est)?|empt(y|iest))\b/.test(t)) return "load_factor";
    if (/\b(passengers?|travell?ers|people|pax|riders)\b/.test(t)) return "passengers";
    if (/\b(on[- ]time|punctual\w*)\b/.test(t)) return "on_time_rate";
    if (/\b(cancell?ed|cancellations?)\b/.test(t)) return "cancelled";
    if (/\b(delay\w*|late)\b/.test(t)) return /\b(average|avg|mean|longest|shortest|minutes?|how late)\b/.test(t) ? "avg_delay_min" : "delayed";
    if (/\b(completed|arrived|finished)\b/.test(t)) return "completed";
    if (/\bdeparted\b/.test(t)) return "departed";
    return "count";
  }
  if (e === "incidents") {
    if (/\bfalse alarms?\b/.test(t) && /\b(rate|percent|share|proportion|%)\b/.test(t)) return "false_alarm_rate";
    if (/\b(acknowledg\w*|respon\w*|reaction)\b/.test(t)) return "avg_ack_min";
    if (/\b(close|closing|resolv\w*|resolution)\b/.test(t) && /\b(time|long|fast|slow|average|minutes?)\b/.test(t)) return "avg_close_min";
    if (/\b(open|active|ongoing|unresolved)\b/.test(t)) return "open";
    if (/\bhigh[- ]severity|serious|critical\b/.test(t)) return "high_severity";
    return "count";
  }
  if (e === "zone_events") {
    if (/\bauto[- ]?depart\w*|left the park\b/.test(t)) return "auto_departures";
    if (/\bwarn\w*\b/.test(t)) return "warnings";
    if (/\balarms?\b/.test(t)) return "alarms";
    if (/\b(dwell\w*|stay\w*|stopp\w*|lingered)\b/.test(t)) return "dwells";
    if (/\b(exit\w*|left|leav\w*)\b/.test(t)) return "exits";
    if (/\b(entr(y|ies)|enter\w*|breach\w*|went into)\b/.test(t)) return "enters";
    return "count";
  }
  if (e === "private_trips") {
    if (/\boverdue\b/.test(t)) return "overdue";
    if (/\b(incidents?|sos|emergenc\w*)\b/.test(t)) return "with_incident";
    if (/\b(active|ongoing|under ?way|on the road|now)\b/.test(t)) return "active";
    if (/\b(completed|arrived|finished)\b/.test(t)) return "completed";
    return "count";
  }
  if (e === "landmarks") {
    if (/\b(pending|waiting|queue|to review|unreviewed)\b/.test(t)) return "pending";
    if (/\brejected\b/.test(t)) return "rejected";
    if (/\bverified\b/.test(t)) return "verified";
    if (/\bapproved\b/.test(t)) return "approved";
    return "count";
  }
  if (e === "ambulance_jobs") {
    if (/\b(rate|percent|share|proportion|%)\b/.test(t) && /\baccept\w*\b/.test(t)) return "accept_rate";
    if (/\b(time|long|fast|slow|minutes?|quick\w*)\b/.test(t) && /\b(accept\w*|respon\w*)\b/.test(t)) return "avg_accept_min";
    if (/\bdeclin\w*\b/.test(t)) return "declined";
    if (/\b(open|active|ongoing)\b/.test(t)) return "open";
    if (/\baccepted\b/.test(t)) return "accepted";
    if (/\b(done|completed|finished)\b/.test(t)) return "done";
    return "count";
  }
  if (e === "ambulance_providers") {
    if (/\b(units?|vehicles?|ambulances available)\b/.test(t) && /\b(units?|how many ambulances)\b/.test(t)) return "units";
    if (/\bavailable\b/.test(t)) return "available";
    return "count";
  }
  if (e === "settlements") {
    if (/\b(net|payouts?)\b/.test(t)) return "net_payout";
    if (/\bfees?\b/.test(t)) return "fees";
    if (/\bcash\b/.test(t)) return "cash_gross";
    if (/\bonline\b/.test(t)) return "online_gross";
    if (/\b(tickets?|fares sold|number of fares)\b/.test(t)) return "fares";
    return "gross";
  }
  return "count";
}

const LANDMARK_WORDS: [RegExp, string][] = [[/\bhospitals?\b/, "hospital"], [/\b(health (centres?|centers?|facilit\w+)|clinics?|primary health)\b/, "health"], [/\bpharmac\w+\b/, "pharmacy"], [/\bpolice\b/, "police"], [/\bfrsc\b/, "frsc"], [/\b(fuel|filling|petrol) stations?\b/, "fuel"], [/\b(motor parks?|transport compan\w+)\b/, "transport"], [/\bgovernment\b/, "government"], [/\bschools?\b/, "school"], [/\bchurche?s?\b/, "church"], [/\bmosques?\b/, "mosque"]];
const TRIGGER_WORDS: [RegExp, string][] = [[/\bpanic|sos\b/, "panic"], [/\bcrash\w*\b/, "crash"], [/\baccidents?\b/, "accident"], [/\bbreakdowns?\b/, "breakdown"], [/\bdeviation|off[- ]route\b/, "deviation"], [/\blong stops?\b/, "long_stop"], [/\bsignal loss|lost signal\b/, "signal_loss"], [/\boverdue\b/, "overdue"], [/\bsecurity|robbery|kidnap\w*\b/, "security"], [/\bduress\b/, "duress"], [/\btamper\w*\b/, "tamper"], [/\bgeofenc\w*|no[- ]go zones?|restricted zones?\b/, "geofence"]];

/**
 * Local router for analytical questions: entity, measure, grouping, order, period and simple filters from the words used.
 * `prev` is the last spec in the chat, so follow-ups such as "and the lowest?", "what about last week?" or "by route" work.
 */
export function parseAnalytic(q: string, prev?: MetricSpec | null, region?: string): MetricSpec | null {
  const t = q.toLowerCase().replace(/[’']/g, "'");
  const short = !!prev && (/^(and|what about|how about|now|same|ok|then|also|versus|vs|by|per)\b/.test(t.trim()) || t.trim().split(/\s+/).length <= 4);
  const follow = short && (!entityIn(t) || /^(and |what about |how about |now |then |ok |same )?(split |broken down |break it down )?(by|per)\b/.test(t.trim()));
  if (!follow && !isAnalyticQuestion(q)) return null;
  const regroup = follow && /^(and |what about |how about |now |then |ok |same )?(split |broken down |break it down )?(by|per)\b/.test(t.trim());
  const entity = (regroup ? prev!.entity : undefined) ?? entityIn(t) ?? (follow ? prev!.entity : undefined);
  if (!entity) return null;
  const base = follow && prev && prev.entity === entity ? prev : null;
  const groupBy = groupIn(t, entity) ?? base?.groupBy;
  const measure = follow && base && measureIn(t, entity) === "count" ? base.measure : measureIn(t, entity);
  const asc = /\b(least|lowest|fewest|smallest|bottom|minimum|min|quietest|shortest|fastest)\b/.test(t);
  let order: "asc" | "desc" = asc ? "asc" : /\b(most|highest|largest|biggest|top|maximum|max|busiest|longest|slowest)\b/.test(t) ? "desc" : base?.order ?? "desc";
  if (/\bworst\b/.test(t)) order = ["on_time_rate"].includes(measure) ? "asc" : "desc";
  if (/\bbest\b/.test(t)) order = ["avg_delay_min", "avg_ack_min", "avg_close_min", "false_alarm_rate"].includes(measure) ? "asc" : "desc";
  const n = /\b(?:top|bottom|first|best|worst)\s+(\d{1,2})\b/.exec(t)?.[1];
  const filters: MetricSpec["filters"] = { ...(base?.filters ?? {}) };
  if (entity === "incidents") {
    const sev = /\b(high|medium|low)[- ]severity\b/.exec(t)?.[1]; if (sev) filters.severity = sev;
    if (groupBy !== "type") for (const [re, trig] of TRIGGER_WORDS) if (re.test(t) && !/\bincidents?\b.*\bby type\b/.test(t)) { filters.type = trig; break; }
    if (/\b(closed|resolved)\b/.test(t) && measure === "count") filters.status = "closed";
  }
  if (entity === "zone_events" && groupBy !== "kind") {
    const k = /\bno[- ]go\b/.test(t) ? "no_go" : /\brestricted\b/.test(t) ? "restricted" : /\bwatch\b/.test(t) ? "watch" : undefined; if (k) filters.kind = k;
  }
  if (entity === "landmarks" && groupBy !== "kind") {
    const k = LANDMARK_WORDS.find(([re]) => re.test(t))?.[1]; if (k) filters.kind = k;
  }
  if (entity === "ambulance_providers" && groupBy !== "status") {
    const st = /\b(pending|verified|rejected|suspended)\b/.exec(t)?.[1]; if (st) filters.status = st;
    if (groupBy !== "type") { const ty = /\b(government|private)\b/.exec(t)?.[1]; if (ty) filters.kind = ty; }
  }
  if (region && resolveRegion(region) && CATALOG[entity].filters.includes("region") && groupBy !== "state" && groupBy !== "zone") filters.region = region;
  const period = parseMPeriod(q) ?? base?.period;
  const raw = { entity, measure, groupBy, period, order, limit: n ? Number(n) : undefined, top: RANK.test(t) || undefined, compare: !groupBy && /\b(compare[ds]?|comparison|vs|versus|change|growth|grew|increase|decrease|up or down|than (last|the previous))\b/.test(t) ? true : undefined, filters };
  const r = normalizeSpec(raw);
  return r.ok ? r.spec : null;
}

/* ---------------------------------------------------------------- answers ---------------------------------------------------------------- */

export type MetricGroup = { label: string; value: number | null; n?: number; link?: string | null };
export type MetricData = {
  spec: MetricSpec; scopeLabel: string; periodLabel: string | null;
  groups: MetricGroup[]; groupCount: number;
  /** The measure over everything in scope (for counts: the grand total; for rates and averages: the overall figure). */
  overall: number | null; overallN: number | null;
  previous?: number | null; previousLabel?: string | null; filterLabel?: string;
};

export function fmtValue(v: number | null | undefined, f: Fmt): string {
  if (v == null || !Number.isFinite(v)) return "–";
  if (f === "naira") return `₦${Math.round(v).toLocaleString("en-NG")}`;
  if (f === "pct") return `${Math.round(v * 10) / 10}%`;
  if (f === "min") return v < 10 ? `${Math.round(v * 10) / 10} min` : `${Math.round(v)} min`;
  if (f === "num") return (Math.round(v * 10) / 10).toLocaleString("en-NG");
  return Math.round(v).toLocaleString("en-NG");
}
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
/** "1 incident", "2 incidents" (the unit nouns in the catalogue are plural). */
export const unitFor = (noun: string, n: number | null | undefined) => (n === 1 ? noun.replace(/fares \(tickets\)/, "fare (ticket)").replace(/(\w+)s\b(?!.*\w+s\b)/, "$1") : noun);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a rate or average is based on ("from 6 departed trips"). */
function baseNoun(spec: MetricSpec): string {
  if (spec.entity === "trips") return ["on_time_rate", "avg_delay_min"].includes(spec.measure) ? "departed trips" : "trips";
  if (spec.entity === "incidents") return spec.measure === "avg_ack_min" ? "acknowledged incidents" : spec.measure === "avg_close_min" ? "closed incidents" : "incidents";
  if (spec.entity === "ambulance_jobs") return spec.measure === "avg_accept_min" ? "accepted requests" : "requests";
  return spec.entity.replace(/_/g, " ");
}

/** The answer text: the direct answer (name and number) first, then context (share, runner-up, change, scope). */
export function composeMetricAnswer(d: MetricData): string {
  const { spec } = d;
  const def = CATALOG[spec.entity];
  const m = def.measures[spec.measure]!;
  const dim = spec.groupBy ? def.dims[spec.groupBy]! : null;
  const when = d.periodLabel ? ` ${d.periodLabel}` : "";
  const scope = `${d.scopeLabel}${d.filterLabel ? ` (${d.filterLabel})` : ""}`;
  const v = (x: number | null | undefined) => fmtValue(x, m.fmt);
  const noun = m.unit ?? m.label;
  const u = (x: number | null | undefined) => (m.fmt === "int" ? ` ${unitFor(noun, x)}` : "");
  const unit = m.fmt === "int" ? ` ${noun}` : "";
  const valued = d.groups.filter((g) => g.value != null);

  if (!dim) {
    if (d.overall == null || (m.additive && d.overall === 0)) return `${m.fmt === "int" ? `No ${noun}` : spec.entity === "settlements" ? "No settlement statements" : `No ${def.label.toLowerCase()} recorded`}${when} ${scope}.`.replace(/\s+/g, " ").trim();
    let s = m.fmt === "int" ? `${v(d.overall)}${u(d.overall)}${when} ${scope}.`
      : m.additive ? `${v(d.overall)} ${m.label}${when} ${scope}.`
      : `${cap(m.label)}${when}: ${v(d.overall)}${d.overallN != null ? ` (based on ${d.overallN.toLocaleString("en-NG")} ${baseNoun(spec)})` : ""} ${scope}.`;
    if (d.previous != null && d.previousLabel) {
      const diff = d.overall - d.previous;
      s += m.fmt === "pct" ? ` ${diff === 0 ? "Unchanged" : `${diff > 0 ? "Up" : "Down"} ${Math.abs(Math.round(diff * 10) / 10)} points`} on ${d.previousLabel} (${v(d.previous)}).`
        : d.previous === 0 ? ` ${cap(d.previousLabel)}: ${v(d.previous)}.` : ` ${diff === 0 ? "Same as" : `${diff > 0 ? "Up" : "Down"} ${Math.abs(pct(diff, d.previous))}% on`} ${d.previousLabel} (${v(d.previous)}).`;
    }
    return s.replace(/\s+/g, " ").trim();
  }

  if (!valued.length) return `No ${m.unit ?? def.label.toLowerCase()} to compare${when} ${scope}.`.replace(/\s+/g, " ").trim();

  if (dim.time) {
    const peak = [...valued].sort((a, b) => b.value! - a.value!)[0]!;
    const low = [...valued].sort((a, b) => a.value! - b.value!)[0]!;
    const vals = valued.map((g) => g.value!);
    const half = Math.floor(vals.length / 2);
    const agg = (xs: number[]) => (m.additive ? xs.reduce((a, b) => a + b, 0) : xs.reduce((a, b) => a + b, 0) / (xs.length || 1));
    const word = spec.groupBy === "hour" ? "hour" : spec.groupBy === "weekday" ? "day of the week" : spec.groupBy!;
    const best = spec.order === "asc" ? low : peak;
    const busiest = spec.order === "asc" ? (m.additive ? "Quietest" : "Lowest") : m.additive ? "Busiest" : "Highest";
    if (m.additive && d.overall === 0) return `No ${noun}${when} ${scope}.`.replace(/\s+/g, " ").trim();
    let s = spec.top
      ? `${busiest} ${word}: ${best.label}, with ${v(best.value)}${u(best.value)}. That is out of ${v(d.overall)}${unit}${when} ${scope}.`
      : m.additive ? `${v(d.overall)}${u(d.overall)}${when} ${scope}. Busiest ${word}: ${peak.label} (${v(peak.value)}).` : `${cap(m.label)}${when}: ${v(d.overall)} overall ${scope}. Highest: ${peak.label} (${v(peak.value)}); lowest: ${low.label} (${v(low.value)}).`;
    const zeros = m.additive ? vals.filter((x) => x === 0).length : 0;
    if (zeros && ["day", "week", "month"].includes(spec.groupBy!)) s += ` ${zeros} of ${vals.length} ${spec.groupBy}s had none.`;
    if (half >= 2 && ["day", "week", "month"].includes(spec.groupBy!)) {
      const a = agg(vals.slice(0, half)), b = agg(vals.slice(vals.length - half));
      s += a === 0 && b === 0 ? "" : a === 0 ? " All of it in the second half of the period." : ` ${Math.abs(pct(b - a, a)) < 5 ? "Roughly flat" : b > a ? `Trending up ${pct(b - a, a)}%` : `Trending down ${Math.abs(pct(b - a, a))}%`} (second half vs first half).`;
    }
    return s.replace(/\s+/g, " ").trim();
  }

  const top = valued[0]!;
  // One visible operator: say so instead of "ranking" a single row.
  if (spec.groupBy === "operator" && valued.length === 1 && d.scopeLabel.startsWith("for ")) {
    return `${top.label} has ${v(top.value)}${u(top.value)}${when}. Your account sees only this operator; comparing operators needs platform-wide access (super admin or the central room).`.replace(/\s+/g, " ").trim();
  }
  const tied = valued.filter((g) => g.value === top.value);
  const phrase = spec.order === "asc" ? m.lo : m.hi;
  const lead = tied.length > 1 && tied.length <= 3
    ? `${tied.map((g) => g.label).join(" and ")} are tied for ${phrase}, with ${v(top.value)}${u(top.value)} each`
    : `${top.label} has ${phrase}: ${v(top.value)}${u(top.value)}`;
  let s = lead;
  if (m.additive && d.overall) s += `, ${pct(top.value!, d.overall)}% of the ${v(d.overall)}${unit}${when} ${scope}.`;
  else if (!m.additive) s += `${top.n != null && tied.length === 1 ? ` (from ${top.n.toLocaleString("en-NG")} ${baseNoun(spec)})` : ""}${when} ${scope}. Overall: ${v(d.overall)}.`;
  else s += `${when} ${scope}.`;
  const rest = valued.slice(tied.length > 1 && tied.length <= 3 ? tied.length : 1, (tied.length > 1 && tied.length <= 3 ? tied.length : 1) + 2);
  if (rest.length) s += ` Next: ${rest.map((g) => `${g.label} (${v(g.value)})`).join(" and ")}.`;
  if (d.groupCount > 1) s += ` ${d.groupCount} ${dim.label.toLowerCase()}${/s$/.test(dim.label) ? "" : d.groupCount === 1 ? "" : "s"} compared.`.replace("statuss", "statuses").replace("countrys", "countries");
  return s.replace(/\s+/g, " ").trim();
}

/** Table for the overlay: label, value and (for counts and sums) share of the total. */
export function metricTable(d: MetricData): { columns: string[]; rows: (string | number)[][]; rowLinks: (string | null)[] } {
  const def = CATALOG[d.spec.entity];
  const m = def.measures[d.spec.measure]!;
  if (!d.spec.groupBy) return { columns: [cap(m.label)], rows: [[fmtValue(d.overall, m.fmt)]], rowLinks: [null] };
  const dim = def.dims[d.spec.groupBy]!;
  const share = m.additive && !dim.time && d.overall ? true : false;
  const base = !m.additive && !dim.time;
  const columns = [dim.label, cap(m.label), ...(share ? ["Share"] : base ? ["Based on"] : [])];
  const rows = d.groups.map((g) => [g.label, fmtValue(g.value, m.fmt), ...(share ? [`${pct(g.value ?? 0, d.overall!)}%`] : base ? [g.n != null ? g.n.toLocaleString("en-NG") : "–"] : [])]);
  return { columns, rows, rowLinks: d.groups.map((g) => g.link ?? null) };
}

export function metricTitle(d: MetricData): string {
  const def = CATALOG[d.spec.entity];
  const m = def.measures[d.spec.measure]!;
  const dim = d.spec.groupBy ? def.dims[d.spec.groupBy]! : null;
  return `${cap(m.label)}${dim ? ` by ${dim.label.toLowerCase()}` : ""}${d.periodLabel ? `, ${d.periodLabel}` : ""}`;
}

/**
 * Numbers in a model-written answer must all come from the tool results (or the question). Anything else is treated as
 * invented and the deterministic answer is used instead.
 */
export function numbersGrounded(reply: string, evidence: string): boolean {
  const norm = (s: string) => s.replace(/(\d),(?=\d{3})/g, "$1");
  const ev = norm(evidence);
  const have = new Set((ev.match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x))));
  for (const tok of norm(reply).match(/\d+(?:\.\d+)?/g) ?? []) {
    const n = Number(tok);
    if (n <= 10 && Number.isInteger(n)) continue; // "top 5", "3 operators", ordinal-ish small numbers
    if (!have.has(String(n)) && !have.has(String(Math.round(n)))) return false;
  }
  return true;
}
