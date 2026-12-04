/**
 * Staff assistant (the floating overlay). It explains the platform, links to the right page section, and answers live data
 * questions by choosing ONE fixed read-only tool (copilotTools.ts), run with this user's own permissions. It never acts:
 * every change is made by a person on the linked page. Text is PII-masked before it is sent or stored; every model call and
 * every tool call is recorded in ai_calls (metadata only).
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { CopilotMessage } from "@/db/schema";
import type { Viewer } from "@/lib/auth";
import { allowedPages } from "@/lib/nav";
import { isStaff, ROLE_LABEL_PLAIN } from "@/lib/permissions";
import { aiOn, aiProviderName } from "./config";
import { extractJson, logAiCall, runAi, type AiActor } from "./run";
import { maskPii } from "./mask";
import { KNOWLEDGE, knowledgeFor, rankKnowledge, type KHit } from "./knowledge";
import { retrieveKnowledge } from "./knowledge/embed";
import { routeQuestion, safeLinks, titleFrom, TOOL_NAMES, type ToolCall, type ToolName } from "./copilotShared";
import { runTool, TOOLS, toolsFor } from "./copilotTools";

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
  if (t.has("count_operators")) out.push("How many operators are in the north?");
  if (t.has("delayed_trips")) out.push("Show delayed trips today");
  if (t.has("list_incidents")) out.push("List open incidents this week");
  if (pages.has("/console")) out.push("Where do I set driver details?");
  if (t.has("list_settlements")) out.push("Settlements this week");
  if (pages.has("/park")) out.push("How do I start a departure?");
  out.push("How do I change my password?");
  return out.slice(0, 5);
}

const Model = z.object({
  tool: z.enum(TOOL_NAMES).optional().catch(undefined),
  args: z.record(z.string(), z.unknown()).optional().catch(undefined),
  reply: z.string().nullable().optional().catch(null),
  links: z.array(z.object({ href: z.string(), label: z.string().optional() })).optional().catch([]),
});

export type CopilotAnswer = CopilotMessage & { role: "assistant" };

function knowledgeAnswer(hits: KHit[], allowedHrefs: { href: string; label: string }[], modelReply: string | null, modelLinks: unknown): CopilotAnswer {
  const top = hits[0];
  const links = safeLinks([...(Array.isArray(modelLinks) ? modelLinks : []), ...hits.slice(0, 3).map((h) => ({ href: h.href, label: h.field ? `${h.e.title}: ${h.e.fields?.find((f) => f.name === h.field)?.label ?? h.field}` : h.e.kind === "page" ? h.e.title : `${h.e.page === h.e.title ? "" : h.e.page + " → "}${h.e.title}` }))], allowedHrefs, 3);
  const text = modelReply?.trim() || (top ? `${top.e.kind === "guide" ? top.e.text.replace(new RegExp(`^${top.e.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "") : `This is on ${top.e.page}${top.e.kind === "section" ? `, in the “${top.e.title}” section` : ""}.`}${top.field ? " The link opens the field directly." : ""}` : "");
  return { role: "assistant", text: maskPii(text).slice(0, 900), at: new Date().toISOString(), links, steps: top?.e.steps?.slice(0, 6) };
}

/** One assistant turn. Never throws; returns a reply that is safe to show and store. */
export async function copilotAnswer(v: Viewer, question: string, history: CopilotMessage[] = []): Promise<CopilotAnswer> {
  const now = () => new Date().toISOString();
  const actor: AiActor = { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" };
  const q = maskPii(question).replace(/\s+/g, " ").trim().slice(0, 600);
  const allowed = allowedPages(v);
  const tools = toolsFor(v);
  const mine = knowledgeFor(allowed);
  const hits = await retrieveKnowledge(q, mine, actor, 4).catch(() => rankKnowledge(q, mine, 4));
  const hist = history.slice(-6).map((m) => `${m.role}: ${maskPii(m.text).slice(0, 200)}`).join("\n");
  const system = [
    "You are the Safe Corridor staff assistant (a Nigerian road-transport safety platform). You help this staff member find pages and understand features, and you can call ONE read-only data tool.",
    `This user's roles: ${rolesOf(v).join(", ")}. They can open only these pages: ${allowed.map((p) => `${p.label} (${p.href})`).join("; ")}.`,
    "Never mention or link pages, data or features outside that list. If asked for something they cannot see or do, say so politely and say who could help.",
    "You only suggest. You never change data; a person makes every change on the linked page. Do not invent numbers: live numbers come only from a tool.",
    tools.length ? `Tools you may call (answer with {"tool": name, "args": {...}}): ${tools.map((t) => `${t.name} ${t.args}: ${t.describe}`).join(" | ")}. "north" means the North-Central, North-East and North-West zones.` : "This user has no data tools.",
    `Otherwise answer with {"reply": "1–3 short sentences", "links": [{"href": "/path#anchor", "label": "…"}]} using the site knowledge given. Answer with one JSON object only.`,
  ].join("\n");
  const knowledge = hits.map((h) => ({ title: h.e.title, page: h.e.page, href: h.href, who: h.e.who, steps: h.e.steps?.slice(0, 4), fields: h.e.fields?.slice(0, 8).map((f) => f.label) }));
  const prompt = `<knowledge>${JSON.stringify(knowledge)}</knowledge>\n<history>${hist}</history>\n<input>${q}</input>`;
  const out = await runAi("copilot", actor, system.length + prompt.length, (p) => p.text({ task: "copilot", system, prompt, maxTokens: 350, temperature: 0.1 }));
  if (!out.ok && ["off", "disabled", "rate_limited"].includes(out.code)) return { role: "assistant", text: out.code === "rate_limited" ? "Too many assistant requests in the last hour. Try again a little later." : (await copilotStatus()).reason ?? out.error, at: now(), refused: true };
  const parsed = out.ok ? Model.safeParse(extractJson(out.value) ?? {}) : null;
  const m = parsed?.success ? parsed.data : null;

  // Which tool, if any: the model's choice, else the local router (also used when the model is unavailable).
  let call: ToolCall | null = m?.tool ? { tool: m.tool, args: (m.args ?? {}) as ToolCall["args"] } : null;
  if (!call && !m?.reply) call = routeQuestion(q);
  if (call) {
    const def = TOOLS[call.tool as ToolName];
    const t0 = Date.now();
    if (!def.allowed(v)) {
      await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: false, latencyMs: 0, error: "denied" });
      return { role: "assistant", text: `Your account can't see ${def.label.toLowerCase()}, so I can't answer that. If you need it, ask ${def.owner}.`, at: now(), refused: true, ai: out.ok };
    }
    try {
      const r = await runTool(v, call.tool, call.args);
      await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: true, latencyMs: Date.now() - t0, outputChars: r.rows.length });
      return { role: "assistant", text: r.summary, at: now(), result: r, links: r.link ? safeLinks([r.link], allowed, 1) : [], ai: out.ok };
    } catch (e) {
      await logAiCall({ feature: `copilot.tool.${call.tool}`, provider: "local", actor, ok: false, latencyMs: Date.now() - t0, error: (e as Error).message === "not_allowed" ? "denied" : "error" });
      return { role: "assistant", text: "I couldn't read that just now. Try again, or open the page directly.", at: now(), ai: out.ok };
    }
  }

  if (hits.length && (hits[0]!.score >= 3 || m?.reply)) return { ...knowledgeAnswer(hits, allowed, m?.reply ?? null, m?.links), ai: out.ok };

  // Something they can't use? Look in the full site map: if the best match is outside their pages, refuse and say who can help.
  const any = rankKnowledge(q, KNOWLEDGE, 1)[0];
  if (any && any.score >= 4 && !mine.some((e) => e.id === any.e.id)) {
    return { role: "assistant", text: `That isn't available to your account.${any.e.who ? ` It's for ${any.e.who.charAt(0).toLowerCase() + any.e.who.slice(1)}; ask one of them, or your organisation's admin.` : " Ask your organisation's admin if you need it."}`, at: now(), refused: true, ai: out.ok };
  }
  const can = tools.map((t) => t.label.toLowerCase());
  return {
    role: "assistant", at: now(), ai: out.ok,
    text: maskPii(m?.reply?.trim() || `I can point you to the right page and explain how things work${can.length ? `, and answer questions about ${can.slice(0, 4).join(", ")}` : ""}. Try one of the suggestions.`).slice(0, 900),
    links: safeLinks(m?.links ?? [], allowed, 3),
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
export async function createSession(userId: string) {
  const [s] = await db.insert(schema.aiChatSessions).values({ userId }).returning();
  return s!;
}
export async function deleteSession(userId: string, id: string) {
  const r = await db.delete(schema.aiChatSessions).where(and(eq(schema.aiChatSessions.id, id), eq(schema.aiChatSessions.userId, userId))).returning({ id: schema.aiChatSessions.id });
  return r.length > 0;
}

/** Ask in a session (created if missing). Stores the masked question and the answer. */
export async function askInSession(v: Viewer, sessionId: string | null, question: string) {
  let s = sessionId ? await getSession(v.user.id, sessionId) : null;
  if (!s) s = await createSession(v.user.id);
  const userMsg: CopilotMessage = { role: "user", text: maskPii(question).replace(/\s+/g, " ").trim().slice(0, 600), at: new Date().toISOString() };
  const answer = await copilotAnswer(v, question, s.messages);
  const messages = [...s.messages, userMsg, answer].slice(-MAX_MESSAGES);
  const title = s.messages.length ? s.title : titleFrom(userMsg.text);
  await db.update(schema.aiChatSessions).set({ messages, title, updatedAt: new Date() }).where(eq(schema.aiChatSessions.id, s.id));
  return { session: { id: s.id, title }, question: userMsg, answer };
}
