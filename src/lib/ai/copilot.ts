/**
 * Staff assistant (the floating overlay). It explains the platform, links to the right page section, and answers live data
 * questions like an analyst: counts, rankings, totals, averages, rates and trends are computed in SQL by query_metrics
 * (metrics.ts / metricsQuery.ts) over every record the user may see, never by the model from a page of rows. The model
 * plans up to three read-only tool calls (copilotTools.ts, run with this user's own permissions), then writes a short
 * answer that leads with the name and the number; numbers it writes must appear in the tool results, otherwise the
 * deterministic answer is used. It never acts: every change is made by a person on the linked page. Text is PII-masked
 * before it is sent or stored; every model call and every tool call is recorded in ai_calls (metadata only).
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { CopilotArea, CopilotMessage } from "@/db/schema";
import { normalizeArea, type Area } from "@/lib/area/geometry";
import type { Viewer } from "@/lib/auth";
import { allowedPages } from "@/lib/nav";
import { isStaff, ROLE_LABEL_PLAIN } from "@/lib/permissions";
import { aiOn, aiProviderName } from "./config";
import { extractJson, logAiCall, runAi, type AiActor } from "./run";
import { maskPii } from "./mask";
import { docsFor } from "@/lib/docs";
import { KNOWLEDGE, knowledgeFor, rankKnowledge, type KHit } from "./knowledge";
import { retrieveKnowledge } from "./knowledge/embed";
import { LIST_TOOLS, regionIn, routeQuestion, safeLinks, titleFrom, TOOL_NAMES, type ToolArgs, type ToolCall, type ToolName } from "./copilotShared";
import { metricsCatalogFor, runTool, TOOLS, toolsFor, type ToolResult } from "./copilotTools";
import { CATALOG, isAnalyticQuestion, normalizeSpec, numbersGrounded, parseAnalytic, type MetricSpec } from "./metrics";
import { entitiesFor, operatorMentioned } from "./metricsQuery";

export const canUseCopilot = (v: Viewer | null) => !!v && isStaff(v);

export async function copilotStatus(): Promise<{ on: boolean; reason: string | null }> {
  if (aiProviderName() === "off") return { on: false, reason: "AI assistance is switched off on this server (no AI provider is set up). Everything still works by hand; ask your platform administrator if you need it." };
  if (!(await aiOn("copilot"))) return { on: false, reason: "The assistant is switched off by the platform administrator (Admin → AI assistance)." };
  return { on: true, reason: null };
}

const rolesOf = (v: Viewer) => (v.isSuperAdmin ? ["Super admin"] : [...new Set(v.memberships.map((m) => ROLE_LABEL_PLAIN[m.role] ?? m.role))]);

/** Questions this account can usefully ask (only tools and pages it may use). */
export function suggestionsFor(v: Viewer): string[] {
  const t = new Set(toolsFor(v).map((x) => x.name));
  const pages = new Set(allowedPages(v).map((p) => p.href));
  const out: string[] = [];
  const e = new Set(entitiesFor(v));
  if (e.has("vehicles")) out.push("Which operator has the largest fleet?");
  if (e.has("incidents")) out.push("Incidents by type this month");
  if (e.has("trips")) out.push("On-time rate by route this month");
  if (e.has("settlements")) out.push("Total net payout this month");
  if (t.has("count_operators")) out.push("How many operators are in the north?");
  if (t.has("delayed_trips")) out.push("Show delayed trips today");
  if (t.has("list_incidents")) out.push("List open incidents this week");
  if (pages.has("/console")) out.push("Where do I set driver details?");
  if (t.has("list_settlements")) out.push("Settlements this week");
  if (pages.has("/park")) out.push("How do I start a departure?");
  out.push("How do I change my password?");
  return out.slice(0, 6);
}

const Call = z.object({ tool: z.enum(TOOL_NAMES), args: z.record(z.string(), z.unknown()).optional().catch(undefined) });
const Model = z.object({
  tool: z.enum(TOOL_NAMES).optional().catch(undefined),
  args: z.record(z.string(), z.unknown()).optional().catch(undefined),
  calls: z.array(z.unknown()).optional().catch(undefined),
  reply: z.string().nullable().optional().catch(null),
  clarify: z.boolean().optional().catch(undefined),
  links: z.array(z.object({ href: z.string(), label: z.string().optional() })).optional().catch([]),
});
const MAX_CALLS = 3;

/** The tool calls a model answer asks for (either {"tool","args"} or {"calls":[…]}), validated, at most three. */
function callsOf(m: z.infer<typeof Model> | null): ToolCall[] {
  if (!m) return [];
  const raw = m.calls?.length ? m.calls : m.tool ? [{ tool: m.tool, args: m.args }] : [];
  return raw.map((c) => Call.safeParse(c)).filter((c) => c.success).map((c) => ({ tool: c.data!.tool, args: (c.data!.args ?? {}) as ToolArgs })).slice(0, MAX_CALLS);
}

/** The last computed query in this chat, so "and the lowest?" or "what about last week?" can build on it. */
function lastSpec(history: CopilotMessage[]): MetricSpec | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const r = history[i]!.result;
    if (history[i]!.role === "assistant" && r?.kind === "metric" && r.spec) { const n = normalizeSpec(r.spec); return n.ok ? n.spec : null; }
  }
  return null;
}

/** The map area this chat is about (the latest area note), validated again before use. */
export function chatArea(history: CopilotMessage[]): { note: CopilotArea; area: Area } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const note = history[i]!.area;
    if (note) { const n = normalizeArea(note.input); return n.ok ? { note, area: n.area } : null; }
  }
  return null;
}

/** Compact, masked view of tool results for the model's second pass (and the evidence numbers are checked against). */
function resultsForModel(rs: ToolResult[]) {
  return rs.map((r) => ({
    tool: r.tool, kind: r.kind, title: r.title, answer: r.summary, columns: r.columns, rows: r.rows.slice(0, 10),
    ...(r.kind === "list" ? { note: r.partial ? `PARTIAL: showing ${r.rows.length} of ${r.total} records. Do not total or rank from these rows.` : `All ${r.total} records.` } : { groups: r.total }),
    link: r.link?.href,
  }));
}

/** Map replay context sent with a question: the moment shown on the map, and the timeline window around it (ISO). */
export type ReplayContext = { at: string; from?: string | null; to?: string | null };
const watText = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" }).format(new Date(iso));
/** Validate a replay context from the browser (times in the past, within a year). */
export function cleanReplay(raw: unknown): ReplayContext | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ok = (x: unknown) => typeof x === "string" && x.length < 40 && Number.isFinite(Date.parse(x)) && Date.parse(x) <= Date.now() + 60_000 && Date.parse(x) > Date.now() - 366 * 86_400_000;
  if (!ok(r.at)) return null;
  return { at: new Date(Date.parse(r.at as string)).toISOString(), from: ok(r.from) ? new Date(Date.parse(r.from as string)).toISOString() : null, to: ok(r.to) ? new Date(Date.parse(r.to as string)).toISOString() : null };
}

function systemPrompt(v: Viewer, allowed: { href: string; label: string }[], tools: { name: string; args: string; describe: string }[], catalog: string, area?: CopilotArea | null, replay?: ReplayContext | null): string {
  const dataTools = area ? [] : tools.filter((t) => t.name !== "query_metrics");
  return [
    "You are the Safe Corridor operations analyst and guide for staff of a Nigerian road-transport safety platform. You answer data questions with numbers computed by tools, and you explain where things are in the app.",
    `This user's roles: ${rolesOf(v).join(", ")}. They can open only these pages: ${allowed.map((p) => `${p.label} (${p.href})`).join("; ")}.`,
    "Never mention or link pages, data or features outside that list. If asked for something they cannot see or do, say so politely and say who could help.",
    "You only read. You never change data; a person makes every change on the linked page.",
    ...(tools.length ? [
      "DATA RULES:",
      "- Every number you give must come from a tool result. Never estimate, and never count or add up rows yourself.",
      "- For questions with: how many, how much, number of, which/who/what … most, least, highest, lowest, largest, biggest, top, bottom, best, worst, busiest; total, sum, average, rate, percentage, share, trend, over time, per day/week/month, by <something>, compare, breakdown: call query_metrics. It computes over ALL matching records in the database.",
      "- The list tools only return a short page of records (they say \"showing 10 of 130\"). Use them only when the person wants to see individual records, never to answer a count, ranking or total.",
      "- \"Fleet\" means vehicles; \"operator\" or \"company\" means the transport operator; \"north\" means North-Central, North-East and North-West.",
      "- Use sensible defaults instead of asking (period: last 30 days; top 5). Ask one short clarifying question only if two readings would give clearly different answers: {\"reply\": \"…?\", \"clarify\": true}.",
      `- Up to ${MAX_CALLS} tool calls per turn: {"calls": [{"tool": "query_metrics", "args": {…}}, …]}. Use several when the question has several parts.`,
      ...(catalog ? [
        `query_metrics args: {"entity", "measure", "groupBy"?, "period"?, "order"?: "desc"|"asc", "limit"?: top-N, "compare"?: true (vs the previous period, without groupBy), "top"?: true (with a time groupBy, lead with the busiest bucket), "filters"?: {operator?, route?, status?, type?, severity?, region?, kind?, vehicle?}}. Entities this user may query:`,
        catalog,
        'Examples: "Which operator has the biggest fleet?" → {"calls":[{"tool":"query_metrics","args":{"entity":"vehicles","measure":"count","groupBy":"operator","order":"desc","limit":5}}]}',
        '"Incidents per day this week" → {"calls":[{"tool":"query_metrics","args":{"entity":"incidents","measure":"count","groupBy":"day","period":"week"}}]}',
        '"Which route had the worst on-time rate this month?" → {"calls":[{"tool":"query_metrics","args":{"entity":"trips","measure":"on_time_rate","groupBy":"route","order":"asc","period":"month"}}]}',
        '"Passengers last week vs the week before" → {"calls":[{"tool":"query_metrics","args":{"entity":"trips","measure":"passengers","period":"week","compare":true}}]}',
        '"How many vehicles does GUO have and how many incidents did they have this month?" → {"calls":[{"tool":"query_metrics","args":{"entity":"vehicles","measure":"count","filters":{"operator":"GUO"}}},{"tool":"query_metrics","args":{"entity":"incidents","measure":"count","period":"month","filters":{"operator":"GUO"}}}]}',
      ] : []),
      dataTools.length ? `Other tools (records, not totals): ${dataTools.map((t) => `${t.name} ${t.args}: ${t.describe}`).join(" | ")}.` : "",
    ] : ["This user has no data tools."]),
    ...(area ? [
      `AREA MODE: this chat is about one map area: ${area.label} (${area.size}). Every query_metrics call is limited to that area automatically; do not add a region filter for it. Questions like "here", "in this area" or "inside" mean this area.`,
      "The <area> block has the counts already computed for this area; quote them directly when they answer the question (reply only, no tool call). Use query_metrics for anything else (rankings, breakdowns, periods).",
      "Zone events (vehicles entering, leaving or staying in geofences, advisories, risk zones and parks, with the outcome: alarm, warning, notified…) recorded inside the area are counted with query_metrics entity zone_events (group by geofence, kind, outcome, operator or day).",
    ] : []),
    ...(replay ? [
      `REPLAY MODE: the person is replaying the map at ${watText(replay.at)} WAT${replay.from && replay.to ? ` (timeline ${watText(replay.from)} to ${watText(replay.to)})` : ""}. "Now", "at this time", "then" and "here" refer to that moment, not the present.`,
      "For what happened in a geofence zone over a time range, call zone_activity {zone, date, from, to}; when no date or time is given it uses the replay moment.",
    ] : []),
    'For questions about the app, answer {"reply": "1–3 short sentences", "links": [{"href": "/path#anchor", "label": "…"}]} using the site knowledge given. Answer with one JSON object only.',
  ].filter(Boolean).join("\n");
}

const ANSWER_SYSTEM = [
  "You are the Safe Corridor operations analyst. Write the final answer to the staff member's question from the tool results.",
  "- First sentence: the direct answer, with the name and the number (e.g. \"GUO Transport has the largest fleet: 24 vehicles\").",
  "- Then at most two short sentences of context: share of the total, the runner-up, the change, and the scope exactly as the result states it (e.g. \"across the operators you can see\", \"in the last 30 days\").",
  "- Use only numbers that appear in the results. Do not repeat the whole table; the app shows it under your answer.",
  "- A result marked PARTIAL is only a page of records: never total or rank from it.",
  "- If the results do not answer the question, say what is missing in one sentence.",
  'Return one JSON object: {"reply": "…", "links": [{"href": "/path#anchor", "label": "…"}]}. If you need one more computation first, return {"calls": [...]} instead (only once).',
].join("\n");

export type CopilotAnswer = CopilotMessage & { role: "assistant" };

function knowledgeAnswer(hits: KHit[], allowedHrefs: { href: string; label: string }[], modelReply: string | null, modelLinks: unknown): CopilotAnswer {
  const top = hits[0];
  const links = safeLinks([...(Array.isArray(modelLinks) ? modelLinks : []), ...hits.slice(0, 3).map((h) => ({ href: h.href, label: h.field ? `${h.e.title}: ${h.e.fields?.find((f) => f.name === h.field)?.label ?? h.field}` : h.e.kind === "page" ? h.e.title : `${h.e.page === h.e.title ? "" : h.e.page + " → "}${h.e.title}` }))], allowedHrefs, 3);
  const text = modelReply?.trim() || (top ? `${top.e.kind === "doc" ? top.e.text.slice(0, 420) : top.e.kind === "guide" ? top.e.text.replace(new RegExp(`^${top.e.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "") : `This is on ${top.e.page}${top.e.kind === "section" ? `, in the “${top.e.title}” section` : ""}.`}${top.field ? " The link opens the field directly." : ""}` : "");
  return { role: "assistant", text: maskPii(text).slice(0, 900), at: new Date().toISOString(), links, steps: top?.e.steps?.slice(0, 6) };
}

/** One assistant turn. Never throws; returns a reply that is safe to show and store. */
export async function copilotAnswer(v: Viewer, question: string, history: CopilotMessage[] = [], opts: { replay?: ReplayContext | null } = {}): Promise<CopilotAnswer> {
  const replay = opts.replay ?? null;
  const now = () => new Date().toISOString();
  const actor: AiActor = { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" };
  const q = maskPii(question).replace(/\s+/g, " ").trim().slice(0, 600);
  const allowed = allowedPages(v);
  const tools = toolsFor(v);
  const mine = knowledgeFor(allowed, KNOWLEDGE, { isSuper: v.isSuperAdmin, signedIn: true });
  const linkable = [...allowed, ...docsFor(v).map((d) => ({ href: `/docs/${d.slug}`, label: d.title }))];
  const hits = await retrieveKnowledge(q, mine, actor, 4).catch(() => rankKnowledge(q, mine, 4));
  const hist = history.slice(-6).map((m) => `${m.role}: ${maskPii(m.text).slice(0, 200)}`).join("\n");
  const prevSpec = lastSpec(history);
  const catalog = metricsCatalogFor(v);
  const inArea = chatArea(history);
  const areaText = inArea ? maskPii(inArea.note.summary).slice(0, 1800) : "";
  const system = systemPrompt(v, allowed, tools, catalog, inArea?.note, replay);
  const histText = history.slice(-6).map((m) => `${m.role}: ${maskPii(m.text).slice(0, 240)}${m.result?.kind === "metric" && m.result.spec ? ` [computed: ${JSON.stringify(m.result.spec)}]` : ""}`).join("\n");
  const knowledge = hits.map((h) => ({ title: h.e.title, page: h.e.page, href: h.href, who: h.e.who, excerpt: h.e.kind === "doc" ? h.e.text.slice(0, 320) : undefined, steps: h.e.steps?.slice(0, 4), fields: h.e.fields?.slice(0, 8).map((f) => f.label) }));
  const prompt = `${inArea ? `<area>${areaText}</area>\n` : ""}${replay ? `<replay>${JSON.stringify(replay)}</replay>\n` : ""}<knowledge>${JSON.stringify(knowledge)}</knowledge>\n<history>${histText || hist}</history>\n<input>${q}</input>`;
  const out = await runAi("copilot", actor, system.length + prompt.length, (p) => p.text({ task: "copilot", system, prompt, maxTokens: 500, temperature: 0.1 }));
  if (!out.ok && ["off", "disabled", "rate_limited"].includes(out.code)) return { role: "assistant", text: out.code === "rate_limited" ? "Too many assistant requests in the last hour. Try again a little later." : (await copilotStatus()).reason ?? out.error, at: now(), refused: true };
  const parsed = out.ok ? Model.safeParse(extractJson(out.value) ?? {}) : null;
  const m = parsed?.success ? parsed.data : null;

  // Which tools: the model's plan, checked against the local analyst router. A count, ranking, total, average or trend is
  // always computed (query_metrics), even if the model reached for a list tool or tried to answer from its own head.
  let calls = callsOf(m);
  const analytic = isAnalyticQuestion(q);
  let local: ToolCall | null = null;
  const spec = parseAnalytic(q, prevSpec, regionIn(q));
  if (spec) {
    if (!spec.filters.operator && spec.groupBy !== "operator" && CATALOG[spec.entity].filters.includes("operator") && entitiesFor(v).includes(spec.entity)) { const op = await operatorMentioned(v, q).catch(() => null); if (op) spec.filters.operator = op; }
    local = spec.entity === "operators" && !spec.groupBy && spec.measure === "count" && !spec.filters.status && !prevSpec ? { tool: "count_operators", args: { region: regionIn(q) } } : { tool: "query_metrics", args: spec as unknown as ToolArgs };
  } else local = routeQuestion(q, { replayAt: replay?.at });
  // "What happened in zone X between 9 and 11": the zone tool, even if an analytic reading also matched.
  const zoneLocal = routeQuestion(q, { replayAt: replay?.at });
  if (zoneLocal?.tool === "zone_activity") local = zoneLocal;
  // "How many vehicles does GUO have?": a visible operator named in the question narrows any ungrouped computation.
  const named = spec?.filters.operator;
  if (named) for (const c of calls) if (c.tool === "query_metrics" && !(c.args.filters as Record<string, unknown> | undefined)?.operator && c.args.groupBy !== "operator") c.args = { ...c.args, filters: { ...((c.args.filters as object) ?? {}), operator: named } };
  // In an area chat only query_metrics is limited to the area; list tools would answer for the whole network, so they are dropped.
  if (inArea) calls = calls.filter((c) => c.tool === "query_metrics" || c.tool === "zone_activity");
  if (inArea && local && local.tool !== "query_metrics" && local.tool !== "zone_activity") local = null;
  if (local?.tool === "zone_activity" && !calls.some((c) => c.tool === "zone_activity")) calls = [local, ...calls.filter((c) => !LIST_TOOLS.has(c.tool))].slice(0, MAX_CALLS);
  // A model reply that only quotes the area's own counts needs no tool.
  if (inArea && !calls.length && m?.reply && !m.clarify && numbersGrounded(m.reply, `${q} ${areaText}`)) {
    return { role: "assistant", text: maskPii(m.reply).slice(0, 900), at: now(), ai: out.ok, links: safeLinks(m.links ?? [], linkable, 3) };
  }
  const onlyLists = calls.length > 0 && calls.every((c) => LIST_TOOLS.has(c.tool));
  if (local?.tool === "query_metrics" && (analytic || prevSpec) && (onlyLists || (!calls.length && !m?.clarify))) calls = [local];
  else if (!calls.length && !m?.reply && local) calls = [local];
  if (!calls.length && m?.clarify && m.reply) return { role: "assistant", text: maskPii(m.reply).slice(0, 400), at: now(), ai: out.ok };

  if (calls.length) {
    const results: ToolResult[] = [];
    const denied: string[] = [];
    const exec = async (list: ToolCall[]) => {
      for (const call of list) {
        if (results.length >= MAX_CALLS) break;
        const def = TOOLS[call.tool as ToolName];
        const t0 = Date.now();
        if (!def.allowed(v)) { denied.push(`Your account can't see ${def.label.toLowerCase()}, so I can't answer that. If you need it, ask ${def.owner}.`); await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: false, latencyMs: 0, error: "denied" }); continue; }
        try {
          const ctx = { area: inArea?.area ?? null, replayAt: replay?.at ?? null };
          let r = await runTool(v, call.tool, call.args, ctx);
          // A model-written query that does not validate falls back to the local analyst's query for the same question.
          if (r.kind === "error" && local?.tool === "query_metrics" && call !== local && JSON.stringify(call.args) !== JSON.stringify(local.args)) r = await runTool(v, local.tool, local.args, ctx);
          await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: r.kind !== "error", latencyMs: Date.now() - t0, outputChars: r.rows.length, error: r.kind === "error" ? "bad_query" : null });
          if (!results.some((x) => x.title === r.title && x.summary === r.summary)) results.push(r);
        } catch (e) {
          const no = (e as Error).message === "not_allowed";
          if (no) denied.push(`Your account can't see that data, so I can't answer it. If you need it, ask ${call.tool === "query_metrics" ? "your operator admin or the super admin" : def.owner}.`);
          await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: false, latencyMs: Date.now() - t0, error: no ? "denied" : "error" });
        }
      }
    };
    await exec(calls);
    if (!results.length) return denied.length ? { role: "assistant", text: denied[0]!, at: now(), refused: true, ai: out.ok } : { role: "assistant", text: "I couldn't read that just now. Try again, or open the page directly.", at: now(), ai: out.ok };

    // Second pass: the model writes the answer from the results (and may ask for one more computation). Its numbers must
    // all appear in the results; otherwise the computed answer is used as written.
    let text = results.map((r) => r.summary).join("\n\n");
    let links: unknown[] = [];
    if (out.ok) {
      for (let round = 0; round < 2; round++) {
        const evidence = JSON.stringify(resultsForModel(results));
        const p2 = `<question>${q}</question>\n${inArea ? `<area>${areaText}</area>\n` : ""}<results>${evidence}</results>`;
        const fin = await runAi("copilot", actor, ANSWER_SYSTEM.length + p2.length, (p) => p.text({ task: "copilot_answer", system: ANSWER_SYSTEM, prompt: p2, maxTokens: 300, temperature: 0.1 }), { skipRateLimit: true });
        const f = fin.ok ? Model.safeParse(extractJson(fin.value) ?? {}) : null;
        const fm = f?.success ? f.data : null;
        const more = callsOf(fm).filter((c) => !calls.some((x) => JSON.stringify(x) === JSON.stringify(c)));
        if (round === 0 && more.length && results.length < MAX_CALLS) { await exec(more); continue; }
        const reply = fm?.reply?.trim();
        if (reply && reply.length <= 700 && numbersGrounded(reply, `${q} ${areaText} ${evidence} ${results.map((r) => r.summary).join(" ")}`)) {
          text = reply;
          links = fm?.links ?? [];
        }
        break;
      }
    }
    const [primary, ...rest] = results;
    const linkSet = safeLinks([...results.map((r) => r.link).filter(Boolean), ...links], linkable, 3);
    return { role: "assistant", text: maskPii(text).slice(0, 900), at: now(), result: primary, ...(rest.length ? { more: rest } : {}), links: linkSet, ai: out.ok };
  }

  // Area chat without the model (or with nothing computed): answer from the area's own counts.
  if (inArea && (!m?.reply || !numbersGrounded(m.reply, `${q} ${areaText}`))) {
    return { role: "assistant", at: now(), ai: out.ok, text: maskPii(`Here is what is inside ${inArea.note.label}: ${inArea.note.summary.replace(/^Area: [^.]*\.\s*/, "")}`).slice(0, 900) };
  }
  // No tool, but the question needs a number: never let a made-up figure through.
  if (analytic && m?.reply && !numbersGrounded(m.reply, q)) {
    const can = tools.map((t) => t.label.toLowerCase());
    return { role: "assistant", at: now(), ai: out.ok, text: can.length ? `I can compute that from ${can.slice(0, 5).join(", ")}. Try naming what to count and how to group it, for example "vehicles by operator" or "incidents by type this month".` : "Your account has no data tools, so I can't compute that. Ask your organisation's admin if you need it." };
  }

  if (hits.length && (hits[0]!.score >= 3 || m?.reply)) return { ...knowledgeAnswer(hits, linkable, m?.reply ?? null, m?.links), ai: out.ok };

  // Something they can't use? Look in the full site map: if the best match is outside their pages, refuse and say who can help.
  const any = rankKnowledge(q, KNOWLEDGE, 1)[0];
  if (any && any.score >= 4 && !mine.some((e) => e.id === any.e.id)) {
    return { role: "assistant", text: `That isn't available to your account.${any.e.who ? ` It's for ${any.e.who.charAt(0).toLowerCase() + any.e.who.slice(1)}; ask one of them, or your organisation's admin.` : " Ask your organisation's admin if you need it."}`, at: now(), refused: true, ai: out.ok };
  }
  const can = tools.map((t) => t.label.toLowerCase());
  return {
    role: "assistant", at: now(), ai: out.ok,
    text: maskPii(m?.reply?.trim() || `I can point you to the right page and explain how things work${can.length ? `, and answer questions about ${can.slice(0, 4).join(", ")}` : ""}. Try one of the suggestions.`).slice(0, 900),
    links: safeLinks(m?.links ?? [], linkable, 3),
  };
}

/* ---------- Sessions (server-side, per user) ---------- */
const MAX_MESSAGES = 80;
export async function listSessions(userId: string) {
  return db.select({ id: schema.aiChatSessions.id, title: schema.aiChatSessions.title, updatedAt: schema.aiChatSessions.updatedAt }).from(schema.aiChatSessions)
    .where(eq(schema.aiChatSessions.userId, userId)).orderBy(desc(schema.aiChatSessions.updatedAt)).limit(50);
}
export async function getSession(userId: string, id: string) {
  const [s] = await db.select().from(schema.aiChatSessions).where(and(eq(schema.aiChatSessions.id, id), eq(schema.aiChatSessions.userId, userId))).limit(1);
  return s ?? null;
}
export async function createSession(userId: string, area?: CopilotArea | null) {
  const messages: CopilotMessage[] = area ? [areaNote(area)] : [];
  const [s] = await db.insert(schema.aiChatSessions).values({ userId, messages, ...(area ? { title: titleFrom(`Area: ${area.label}`) } : {}) }).returning();
  return s!;
}
/** The note that pins a chat to a map area (shown as a chip; read back by chatArea). */
export function areaNote(area: CopilotArea): CopilotMessage {
  return { role: "assistant", text: `Area: ${area.label} · ${area.size}. Questions in this chat are about this area.`, at: new Date().toISOString(), area };
}
export async function deleteSession(userId: string, id: string) {
  const r = await db.delete(schema.aiChatSessions).where(and(eq(schema.aiChatSessions.id, id), eq(schema.aiChatSessions.userId, userId))).returning({ id: schema.aiChatSessions.id });
  return r.length > 0;
}

/** Ask in a session (created if missing). Stores the masked question and the answer. */
export async function askInSession(v: Viewer, sessionId: string | null, question: string, area?: CopilotArea | null, replay?: ReplayContext | null) {
  let s = sessionId ? await getSession(v.user.id, sessionId) : null;
  if (!s) s = await createSession(v.user.id, area);
  else if (area && chatArea(s.messages)?.note.summary !== area.summary) s = { ...s, messages: [...s.messages, areaNote(area)] };
  const userMsg: CopilotMessage = { role: "user", text: maskPii(question).replace(/\s+/g, " ").trim().slice(0, 600), at: new Date().toISOString() };
  const answer = await copilotAnswer(v, question, s.messages, { replay });
  const messages = [...s.messages, userMsg, answer].slice(-MAX_MESSAGES);
  const title = s.messages.length ? s.title : titleFrom(userMsg.text);
  await db.update(schema.aiChatSessions).set({ messages, title, updatedAt: new Date() }).where(eq(schema.aiChatSessions.id, s.id));
  return { session: { id: s.id, title }, question: userMsg, answer };
}
