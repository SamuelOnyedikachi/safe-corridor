/** Pure helpers for the staff assistant overlay (no database): link checks, page matching, titles, overlay geometry. */
import type { NavItem } from "@/lib/nav";
import { parseAnalytic } from "./metrics";

export type Link = { href: string; label: string };

/** Keeps only same-site links to pages this person may open (by path, query allowed). Never an external or protocol URL. */
export function safeLinks(links: unknown, allowed: Pick<NavItem, "href" | "label">[], max = 4): Link[] {
  if (!Array.isArray(links)) return [];
  const out: Link[] = [];
  for (const l of links) {
    if (!l || typeof l !== "object") continue;
    const href = String((l as Link).href ?? "").trim();
    if (!href.startsWith("/") || href.startsWith("//") || /[\\\s<>"]/.test(href) || href.length > 300) continue;
    const path = href.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
    const hit = allowed.find((a) => path === a.href || (a.href !== "/" && path.startsWith(a.href + "/")));
    if (!hit) continue;
    const label = String((l as Link).label ?? hit.label).replace(/[<>]/g, "").trim().slice(0, 60) || hit.label;
    if (!out.some((o) => o.href === href)) out.push({ href, label });
    if (out.length >= max) break;
  }
  return out;
}

const SYN: Record<string, string[]> = {
  "/": ["live map", "map", "public map", "where are the buses"],
  "/control": ["control room", "control", "monitor", "live trips", "sos", "panic"],
  "/dashboard": ["dashboard", "overview", "kpi"],
  "/departures": ["departures", "departure board", "board"],
  "/park": ["park", "boarding", "manifest", "ticket", "sell"],
  "/driver": ["driver app", "my trip"],
  "/finance": ["finance", "cash", "settlement", "money", "revenue"],
  "/console": ["fleet", "vehicles", "routes", "buses"],
  "/admin/parks": ["motor parks", "parks list", "add park"],
  "/passengers": ["passengers", "directory"],
  "/admin/import": ["import", "csv", "upload"],
  "/admin/orgs": ["organisations", "operators", "agencies", "companies"],
  "/admin/staff": ["staff", "accounts", "users", "invite"],
  "/admin/corridors": ["risk zones", "advisories", "corridors"],
  "/admin/landmarks": ["landmarks", "hospitals", "police stations"],
  "/admin/landmarks/review": ["landmark review", "review queue", "pending hospitals"],
  "/admin/ambulances": ["ambulance providers", "ambulance services", "ambulance applications"],
  "/admin/schedules": ["schedules", "timetable"],
  "/reports": ["reports", "analytics", "charts"],
  "/admin/settings": ["settings", "platform settings", "draw tools"],
  "/admin/audit": ["audit", "audit log", "who did"],
  "/admin/ai": ["ai settings", "ai assistance"],
  "/account": ["my account", "password", "sign out", "log out", "profile"],
  "/control/search": ["search incidents", "incident search"],
  "/control/reports": ["reports inbox", "driver reports"],
};

/** Pages the question seems to ask for, best first (only from what this person may open). */
export function pagesFor(q: string, allowed: NavItem[], max = 3): Link[] {
  const t = ` ${q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ")} `;
  const scored = allowed.map((a) => {
    const words = [a.label.toLowerCase(), ...(SYN[a.href] ?? [])];
    const s = Math.max(0, ...words.map((w) => (t.includes(` ${w} `) || t.includes(` ${w}s `) ? w.length + 2 : 0)));
    return { a, s };
  }).filter((x) => x.s > 0).sort((x, y) => y.s - x.s);
  return scored.slice(0, max).map(({ a }) => ({ href: a.href, label: a.label }));
}

/** Questions about incidents go to the incident search (which already respects who may see what). */
export function looksLikeIncidentQuery(q: string) {
  return /\b(incidents?|sos|panic|breakdowns?|accidents?|alerts?|robbery|kidnap\w*|crash\w*)\b/i.test(q) && /\b(show|find|list|any|how many|search|which|last|this|today|yesterday|week|near)\b/i.test(q);
}

export const titleFrom = (q: string) => { const t = q.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 45)}…` : t || "New chat"; };

export type Box = { x: number; y: number; w: number; h: number };
/** Keeps the overlay on screen and within its size limits. */
export function clampBox(b: Box, vw: number, vh: number, min = { w: 300, h: 320 }): Box {
  const w = Math.round(Math.min(Math.max(b.w, min.w), Math.max(min.w, vw - 16)));
  const h = Math.round(Math.min(Math.max(b.h, min.h), Math.max(min.h, vh - 16)));
  return { w, h, x: Math.round(Math.min(Math.max(b.x, 8), Math.max(8, vw - w - 8))), y: Math.round(Math.min(Math.max(b.y, 8), Math.max(8, vh - h - 8))) };
}

/* ---------- AI launcher badge placement ---------- */
export type Edge = "left" | "right";
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Spot = { edge: Edge; ratio: number }; // ratio: 0 = top, 1 = bottom of the free vertical band

const hit = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where to put the small launcher so it never covers anything: start from the remembered edge/height, then move up
 * (and if needed to the other edge) until it clears every obstacle (map controls, footer nav, drawers, toasts, submit
 * buttons, bottom bars). Returns null if there is no free spot, in which case the badge hides.
 */
export function placeBadge(spot: Spot, size: number, vw: number, vh: number, obstacles: Rect[], inset = { top: 0, right: 0, bottom: 0, left: 0 }, gap = 8, maxShift = Infinity, sameEdge = false): { x: number; y: number; edge: Edge } | null {
  const minY0 = 64 + inset.top, maxY0 = vh - size - 12 - inset.bottom;
  const start0 = minY0 + (maxY0 - minY0) * Math.min(1, Math.max(0, spot.ratio));
  const minY = Math.max(minY0, start0 - maxShift), maxY = Math.min(maxY0, start0 + maxShift);
  if (maxY < minY) return null;
  const startY = start0;
  const edges: Edge[] = sameEdge ? [spot.edge] : spot.edge === "left" ? ["left", "right"] : ["right", "left"];
  const grow = (r: Rect): Rect => ({ left: r.left - gap, top: r.top - gap, right: r.right + gap, bottom: r.bottom + gap });
  const obs = obstacles.map(grow);
  for (const edge of edges) {
    const x = edge === "left" ? 12 + inset.left : vw - size - 12 - inset.right;
    // Search outward from the preferred height: up first (footers live at the bottom), then down.
    for (let d = 0; d <= maxY0 - minY0; d += 8) {
      for (const y of [startY - d, startY + d]) {
        if (y < minY || y > maxY) continue;
        const me: Rect = { left: x, top: y, right: x + size, bottom: y + size };
        if (!obs.some((o) => hit(me, o))) return { x: Math.round(x), y: Math.round(y), edge };
      }
    }
  }
  return null;
}

/**
 * Fallback when there is no free spot for the round badge (long forms and lists on phones): a slim tab flush with the
 * screen edge, inside the page margin, so it still never covers anything. Null when even that is blocked.
 */
export function placeTab(spot: Spot, w: number, h: number, vw: number, vh: number, obstacles: Rect[], inset = { top: 0, right: 0, bottom: 0, left: 0 }, maxShift = Infinity, sameEdge = false): { x: number; y: number; edge: Edge } | null {
  const minY0 = 64 + inset.top, maxY0 = vh - h - 12 - inset.bottom;
  if (maxY0 < minY0) return null;
  const startY = minY0 + (maxY0 - minY0) * Math.min(1, Math.max(0, spot.ratio));
  const minY = Math.max(minY0, startY - maxShift), maxY = Math.min(maxY0, startY + maxShift);
  const edges: Edge[] = sameEdge ? [spot.edge] : spot.edge === "left" ? ["left", "right"] : ["right", "left"];
  for (const edge of edges) {
    const x = edge === "left" ? inset.left : vw - w - inset.right;
    for (let d = 0; d <= maxY0 - minY0; d += 8) {
      for (const y of [startY - d, startY + d]) {
        if (y < minY || y > maxY) continue;
        const me: Rect = { left: x, top: y, right: x + w, bottom: y + h };
        if (!obstacles.some((o) => hit(me, o))) return { x: Math.round(x), y: Math.round(y), edge };
      }
    }
  }
  return null;
}

/** How far page content (not floating UI) may push the launcher away from its spot before it stops avoiding content. */
export const LAUNCHER_MAX_LIFT = 96;
/**
 * The launcher's spot: its remembered place (bottom-right by default, just above the footer).
 *  1. Clear of everything, on its own edge, at most LAUNCHER_MAX_LIFT from the spot (page content lifts it a little).
 *  2. Phones only: the slim edge tab there, so it never covers a form field.
 *  3. Otherwise it stays at its spot and only floating UI (map controls, toasts, dialogs, bottom bars, footers) moves it:
 *     page content scrolls under it, so a long table no longer pushes it halfway up the screen or to the other side.
 *  4. The tab, when even floating UI leaves no room for the badge.
 */
export function placeLauncher(spot: Spot, badge: number, tab: { w: number; h: number }, vw: number, vh: number, floating: Rect[], content: Rect[], inset = { top: 0, right: 0, bottom: 0, left: 0 }): { x: number; y: number; edge: Edge; tab?: boolean } | null {
  const all = [...floating, ...content];
  const near = placeBadge(spot, badge, vw, vh, all, inset, 8, LAUNCHER_MAX_LIFT, true);
  if (near) return near;
  if (vw < 640) {
    const nearTab = placeTab(spot, tab.w, tab.h, vw, vh, all, inset, LAUNCHER_MAX_LIFT, true);
    if (nearTab) return { ...nearTab, tab: true };
  }
  const free = placeBadge(spot, badge, vw, vh, floating, inset);
  if (free) return free;
  const t = placeTab(spot, tab.w, tab.h, vw, vh, floating, inset);
  return t ? { ...t, tab: true } : null;
}

/* ---------- Tool routing (used by the mock provider and as the fallback when the model is unavailable) ---------- */
export const TOOL_NAMES = ["query_metrics", "count_operators", "delayed_trips", "list_incidents", "list_vehicles", "list_parks", "list_routes", "departures_today", "list_settlements", "list_advisories", "list_private_trips", "landmark_review", "list_ambulance_jobs", "list_ambulance_providers", "zone_activity"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
export type Period = "today" | "yesterday" | "week" | "month";
export type ToolArgs = { region?: string; period?: Period; status?: "open" | "closed" | "all" | "overdue"; limit?: number } & Record<string, unknown>;
/** Tools that return a short page of records (the model must not total or rank from these). */
export const LIST_TOOLS: ReadonlySet<string> = new Set(["count_operators", "delayed_trips", "list_incidents", "list_vehicles", "list_parks", "list_routes", "departures_today", "list_settlements", "list_advisories", "list_private_trips", "landmark_review", "list_ambulance_jobs", "list_ambulance_providers"]);
export type ToolCall = { tool: ToolName; args: ToolArgs };

export function parsePeriod(q: string, dflt: Period = "week"): Period {
  const t = q.toLowerCase();
  if (/\byesterday\b/.test(t)) return "yesterday";
  if (/\btoday\b|\bthis morning\b|\bnow\b|\bcurrently\b/.test(t)) return "today";
  if (/\bmonth\b|\b30 days\b/.test(t)) return "month";
  if (/\bweek\b|\b7 days\b/.test(t)) return "week";
  return dflt;
}
/** Region words in a question: "in the north", "in Kano", "north east", "operators in Lagos State". */
export function regionIn(q: string): string | undefined {
  const t = q.toLowerCase();
  const zone = /\b(north[\s-]?central|north[\s-]?east|north[\s-]?west|south[\s-]?east|south[\s-]?south|south[\s-]?west|middle belt|niger delta)\b/.exec(t);
  if (zone) return zone[1];
  if (/\b(north|northern|arewa)\b/.test(t)) return "north";
  if (/\b(south|southern)\b/.test(t)) return "south";
  const m = /\b(?:in|from|at|around|within)\s+([a-z][a-z .'-]{1,30}?)(?:\s+state)?(?:[?.!,]|\s+(?:today|yesterday|this|last|now|please)\b|$)/.exec(t);
  return m?.[1]?.trim();
}

/* ---------- "What happened in zone X between 9 and 11am on <date>?" (map replay) ---------- */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "9", "9am", "09:30", "11 pm", "21:15" → minutes after midnight (null if not a time). `pmHint` applies to a bare hour. */
export function parseClock(s: string, pmHint?: "am" | "pm"): number | null {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(s);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] ?? 0);
  const ap = (m[3]?.[0]?.toLowerCase() === "p" ? "pm" : m[3] ? "am" : pmHint);
  if (h > 23 || min > 59) return null;
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h * 60 + min;
}
/** A date in the question, as YYYY-MM-DD (WAT): ISO, "3 Dec", "Dec 3rd", "yesterday", "today". `base` is "today" (replay date when replaying). */
export function parseDay(q: string, base: string): string | null {
  const t = q.toLowerCase();
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const shift = (d: string, days: number) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (/\byesterday\b/.test(t)) return shift(base, -1);
  if (/\btoday\b|\bthis morning\b|\bthis afternoon\b|\bthis evening\b/.test(t)) return base;
  const a = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b(?:\s+(20\d{2}))?/.exec(t);
  const b = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(20\d{2}))?/.exec(t);
  const hit = a ? { d: Number(a[1]), m: MONTHS.indexOf(a[2]), y: a[3] } : b ? { d: Number(b[2]), m: MONTHS.indexOf(b[1]), y: b[3] } : null;
  if (!hit || hit.d < 1 || hit.d > 31) return null;
  let y = hit.y ? Number(hit.y) : Number(base.slice(0, 4));
  const cand = `${y}-${String(hit.m + 1).padStart(2, "0")}-${String(hit.d).padStart(2, "0")}`;
  if (!hit.y && cand > base) y -= 1; // "3 Dec" asked in January means last December
  return `${y}-${String(hit.m + 1).padStart(2, "0")}-${String(hit.d).padStart(2, "0")}`;
}
/** The zone named in a question: quoted, "zone X", "X zone", or "in/at/inside X" before the time words. */
export function zoneNameIn(q: string): string | null {
  const quoted = /["“'‘]([^"”'’]{2,60})["”'’]/.exec(q);
  if (quoted) return quoted[1].trim();
  const stop = "(?=\\s+(?:between|from|on|yesterday|today|this|last|during|at\\s+\\d|since)\\b|[?.!,]|$)";
  const z1 = new RegExp(`\\b(?:zone|geofence)\\s+(?:called\\s+|named\\s+)?(?!(?:between|from|on|yesterday|today|this|last)\\b)([A-Za-z0-9][\\w .'&/-]{1,60}?)${stop}`, "i").exec(q);
  if (z1) return z1[1].replace(/\s+(zone|geofence)$/i, "").trim();
  const z2 = new RegExp(`\\b(?:in|at|inside|around|near|within)\\s+(?:the\\s+)?(?!(?:between|from|on|yesterday|today|this|last)\\b)([A-Za-z0-9][\\w .'&/–-]{1,60}?)(?:\\s+(?:zone|geofence))?${stop}`, "i").exec(q);
  return z2 ? z2[1].replace(/\s+(zone|geofence)$/i, "").trim() : null;
}
/**
 * "What happened in zone Okene bypass between 9 and 11am on 3 Dec?" → zone_activity { zone, date, from, to } (WAT).
 * `replayAt` (ISO) is the map replay moment: it sets the default date and window (the hour before it).
 */
export function parseZoneActivity(q: string, opts: { replayAt?: string | null; now?: Date } = {}): ToolCall | null {
  const t = q.toLowerCase();
  const asks = /\b(what happened|what went on|what was going on|what's been happening|activity|happen(?:ed|ing)?|went on|replay|timeline|events?)\b/.test(t);
  const zoneWord = /\b(zone|geofence|geo-fence)\b/.test(t);
  if (!asks || (!zoneWord && !/\b(between|from)\b/.test(t))) return null;
  const zone = zoneNameIn(q);
  if (!zone) return null;
  const ref = opts.replayAt ? new Date(opts.replayAt) : opts.now ?? new Date();
  const base = new Date(ref.getTime() + 3_600_000).toISOString().slice(0, 10);
  const date = parseDay(q, base) ?? base;
  const r = /\b(?:between|from)\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*(?:and|to|until|till|-|–)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)/i.exec(q);
  const args: ToolArgs = { zone, date };
  if (r) {
    const endAp = /pm/i.test(r[2]) ? "pm" : /am/i.test(r[2]) ? "am" : undefined;
    let a = parseClock(r[1], /am|pm/i.test(r[1]) ? undefined : endAp);
    const b = parseClock(r[2]);
    if (a != null && b != null && a > b && endAp === "pm" && !/am|pm/i.test(r[1])) a = parseClock(r[1], "am");
    if (a != null && b != null) { args.from = hhmm(a); args.to = hhmm(b); }
  }
  return { tool: "zone_activity", args };
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function routeQuestion(q: string, opts: { replayAt?: string | null } = {}): ToolCall | null {
  const t = q.toLowerCase();
  const zoneAct = parseZoneActivity(q, opts);
  if (zoneAct) return zoneAct;
  // Anything that needs a computed number (how many, which … most, total, average, trend, by X) is aggregated in SQL.
  const spec = parseAnalytic(q, null, regionIn(q));
  if (spec) {
    if (spec.entity === "operators" && !spec.groupBy && spec.measure === "count" && !spec.filters.status) return { tool: "count_operators", args: { region: regionIn(q) } };
    return { tool: "query_metrics", args: spec as unknown as ToolArgs };
  }
  if (/\b(where (do|can|is|are|should)|how (do|can|should) (i|we)|how to)\b/.test(t) && !/\bhow many\b/.test(t)) return null;
  const ask = /\b(how many|count|number of|list|show|which|what|any|find|give me|are there|see)\b/.test(t);
  if (!ask) return null;
  if (/\bambulances?\b/.test(t)) return /\b(providers?|services?|applications?|applied|onboard\w*|verified|pending)\b/.test(t) && !/\b(requests?|jobs?|dispatch\w*|sent)\b/.test(t) ? { tool: "list_ambulance_providers", args: {} } : { tool: "list_ambulance_jobs", args: { period: parsePeriod(q, "week"), status: /\b(open|active|ongoing)\b/.test(t) ? "open" : "all" } };
  if (/\bprivate (trips?|journeys?|travell?ers?|cars?|travel)\b/.test(t)) return { tool: "list_private_trips", args: { status: /\boverdue\b/.test(t) ? "overdue" : /\b(active|ongoing|now|on the road)\b/.test(t) ? "open" : "all" } };
  if (/\b(landmark review|review queue|pending (review|landmarks?|hospitals?|health)|landmarks? (to|awaiting|waiting) review)\b/.test(t)) return { tool: "landmark_review", args: {} };
  if (/\b(operators?|transport companies|companies|bus companies|transporters)\b/.test(t)) return { tool: "count_operators", args: { region: regionIn(q) } };
  if (/\b(delayed|late|delays?|behind schedule|overdue)\b/.test(t) && /\b(trips?|buses|departures?|journeys?|vehicles?)\b/.test(t)) return { tool: "delayed_trips", args: { period: parsePeriod(q, "today") } };
  if (/\b(incidents?|sos|panic|alarms?|emergenc\w*|breakdowns?|accidents?|crash\w*)\b/.test(t)) return { tool: "list_incidents", args: { period: parsePeriod(q, "week"), status: /\b(closed|resolved)\b/.test(t) ? "closed" : /\b(open|active|ongoing|unresolved)\b/.test(t) ? "open" : "all" } };
  if (/\b(settlements?|payouts?|statements?|revenue|takings)\b/.test(t)) return { tool: "list_settlements", args: { period: parsePeriod(q, "week") } };
  if (/\b(advisor(y|ies)|road ?blocks?|flood\w*|closures?)\b/.test(t)) return { tool: "list_advisories", args: {} };
  if (/\b(departures?|trips? (?:today|leaving)|leaving today)\b/.test(t)) return { tool: "departures_today", args: {} };
  if (/\b(motor parks?|parks?)\b/.test(t)) return { tool: "list_parks", args: { region: regionIn(q) } };
  if (/\b(routes?)\b/.test(t)) return { tool: "list_routes", args: {} };
  if (/\b(vehicles?|buses|fleet|plates?)\b/.test(t)) return { tool: "list_vehicles", args: {} };
  return null;
}
