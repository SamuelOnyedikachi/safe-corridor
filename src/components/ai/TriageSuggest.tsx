"use client";
import { useRef, useState } from "react";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { fillForm, postJson } from "./client";

/** "Suggest type (AI)" inside the Log incident form: reads the description, pre-selects the type, records the suggestion. */
export function TriageSuggest({ dark = false }: { dark?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sug, setSug] = useState("");
  async function go() {
    const form = ref.current?.closest("form");
    const text = (form?.elements.namedItem("description") as HTMLTextAreaElement | null)?.value ?? "";
    if (text.trim().length < 5) { setMsg("Write the description first."); return; }
    setBusy(true); setMsg(null);
    const r = await postJson<{ trigger?: string; severity?: string; summary?: string; label?: string }>("/api/ai/triage", { text });
    setBusy(false);
    if (!r.ok || !r.trigger) { setMsg(r.error ?? "No suggestion. Pick the type yourself."); return; }
    if (form) fillForm(form, { trigger: r.trigger });
    setSug(JSON.stringify({ trigger: r.trigger, severity: r.severity, summary: r.summary }));
    setMsg(`${r.label}: ${TRIGGER_LABEL[r.trigger as Trigger] ?? r.trigger}, ${r.severity} severity. ${r.summary ?? ""}`);
  }
  return (
    <div ref={ref} className="flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="aiSuggestion" value={sug} />
      <button type="button" className={`btn btn-sm ${dark ? "btn-ghost" : "btn-ghost"}`} disabled={busy} onClick={go}><span aria-hidden>✦</span> {busy ? "Thinking…" : "Suggest type (AI)"}</button>
      {msg && <span className="opacity-80" role="status"><span className="ai-pill mr-1">AI</span>{msg}</span>}
    </div>
  );
}
