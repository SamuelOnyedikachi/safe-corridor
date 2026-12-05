import { routeQuestion } from "./copilotShared";
import type { AiProvider, ProviderResult } from "./provider";
import type { ModelKind } from "./config";
import { heuristicIntent, heuristicSearch, heuristicTriage, localEmbed } from "./local";

/**
 * Deterministic mock provider (AI_PROVIDER=mock): used by the tests and the demo walkthrough. It never calls the network.
 * Vision answers are fixed fixtures that match the demo seed (a Garrison → Utako ticket, a fictional voter card, an insurance
 * certificate). Text answers come from the local heuristics. Costs are reported as 0.
 */
import { cleanName, levelOf } from "../facilities";
export const MOCK_TRANSCRIPT = "The bus don break down after Lokoja, engine smoke dey come out and the driver no dey pick phone.";

const between = (s: string, tag: string) => { const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(s); return m ? m[1]!.trim() : ""; };
const today = (prompt: string) => /Today is (\d{4}-\d{2}-\d{2})/.exec(prompt)?.[1] ?? new Date().toISOString().slice(0, 10);

export function mockVisionAnswer(task: string, prompt: string): string {
  const day = today(prompt);
  const y = Number(day.slice(0, 4));
  if (task === "ticket") return JSON.stringify({
    operator: "Garden City Motor", originPark: "Garison Motor Park Port Harcourt", destinationPark: "Utako Park Abuja", from: "Port Harcourt", to: "Abuja",
    date: day, time: "06:30", plate: "RSH 517 XA", seat: "7", fareNaira: 45000, ticketNumber: "GCL-004512", passengerName: "Oluwaseun Afolabi",
  });
  if (task === "id") return JSON.stringify({ fullName: "Amaka Chioma Okafor", idType: "voter_card", idNumber: "90F5B1C2345678901", nin: null, dateOfBirth: "1990-04-12" });
  if (task === "doc") return JSON.stringify({ documentType: "insurance", expiryDate: `${y + 1}-03-31`, plate: "RSH-482-XA", issuer: "Leadway Assurance" });
  return "{}";
}

export function mockTextAnswer(task: string, prompt: string): string {
  const input = between(prompt, "input");
  if (task === "triage") return JSON.stringify(heuristicTriage(input));
  if (task.startsWith("search:")) return JSON.stringify(heuristicSearch(input, task.slice(7) as "incidents" | "audit"));
  if (task === "assistant") return JSON.stringify({ ...heuristicIntent(input), reply: null });
  if (task === "copilot") { let replayAt: string | undefined; try { replayAt = (JSON.parse(between(prompt, "replay") || "{}") as { at?: string }).at; } catch { /* none */ } return JSON.stringify(routeQuestion(input, { replayAt }) ?? { reply: null, links: [] }); }
  // Second pass (final wording): the mock leaves it to the computed answer.
  if (task === "copilot_answer") return JSON.stringify({ reply: null });
  if (task === "brief") {
    const f = JSON.parse(between(prompt, "facts") || "{}") as Record<string, unknown>;
    const lines = [
      `${String(f.type ?? "Incident")} (${String(f.severity ?? "?")} severity), ${String(f.status ?? "open")}, raised ${String(f.raisedAt ?? "")} WAT.`,
      f.near ? `Last known area: near ${String(f.near)}.` : "Last known area: not available.",
      `Vehicle: ${[f.vehicle, f.operator].filter(Boolean).join(", ") || "unknown"}${f.route ? `, route ${String(f.route)}` : ""}.`,
      f.passengers != null ? `On board per manifest: ${String(f.passengers)} passenger(s)${f.children ? `, including ${String(f.children)} child(ren)` : ""}.` : "Manifest: not shared for this incident.",
      Array.isArray(f.timeline) && f.timeline.length ? `So far: ${(f.timeline as string[]).slice(-4).join("; ")}.` : "",
    ].filter(Boolean);
    return lines.join("\n");
  }
  if (task === "facilityClean") {
    // Deterministic stand-in: the rule-based clean-up, in the model's answer format.
    const items = between(prompt, "input").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) as { i: number; kind: string; name: string; phone?: string | null }; } catch { return null; } })
      .filter((x): x is { i: number; kind: string; name: string; phone?: string | null } => !!x)
      .map((x) => ({ i: x.i, name: cleanName(x.name), level: levelOf(x.kind, x.name, {}) ?? "", phones: x.phone ? x.phone.split(/;\s*/) : [], note: null }));
    return JSON.stringify({ items });
  }
  if (task === "settlement") {
    const f = JSON.parse(between(prompt, "facts") || "{}") as Record<string, unknown>;
    return `${String(f.park ?? "This park")}: ${String(f.metric ?? "a value").toLowerCase()} (${String(f.value ?? "?")} on ${String(f.day ?? "the day")}, against a usual ${String(f.usual ?? "?")}). Check the cash book and cancellations for that day before settling.`;
  }
  return "";
}

export function mockProvider(models: Record<ModelKind, string>): AiProvider {
  const r = <T>(output: T, kind: ModelKind): ProviderResult<T> => ({ output, model: `mock:${models[kind]}`, costUsd: 0, outputChars: typeof output === "string" ? output.length : undefined });
  return {
    name: "mock",
    model: (k) => `mock:${models[k]}`,
    text: async (q) => r(mockTextAnswer(q.task, q.prompt), "text"),
    vision: async (q) => r(mockVisionAnswer(q.task, q.prompt), "vision"),
    embed: async (texts) => r(texts.map((t) => localEmbed(t)), "embed"),
    transcribe: async (q) => {
      const m = /^data:text\/plain;base64,(.*)$/.exec(q.audio);
      return r(m ? Buffer.from(m[1]!, "base64").toString("utf8") : MOCK_TRANSCRIPT, "asr");
    },
  };
}
