"use client";
import { useState } from "react";
import { VoiceButton } from "./Voice";
import { postJson } from "./client";

/** Driver / passenger "Report a problem": typed or spoken, sent to the control room's report queue for staff to triage. */
export function ReportProblem({ voice, dark = true, tripId }: { voice: boolean; dark?: boolean; tripId?: string | null }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [via, setVia] = useState<"text" | "voice">("text");
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  async function send() {
    setBusy(true); setMsg(null);
    const r = await postJson<{ message?: string }>("/api/ai/report", { text, via, tripId });
    setBusy(false);
    if (r.ok) { setText(""); setVia("text"); setMsg({ ok: true, t: r.message ?? "Sent." }); } else setMsg({ ok: false, t: r.error ?? "Could not send. Call the control room." });
  }
  return (
    <div className="grid gap-2" data-ai="report">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} className={dark ? "dark-field" : "field"} placeholder="What is the problem? (any language)" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-sm btn-ink" disabled={busy || text.trim().length < 5} onClick={send}>{busy ? "Sending…" : "Send report"}</button>
        {voice && <VoiceButton dark={dark} onText={(t) => { setText((x) => (x ? `${x} ${t}` : t)); setVia("voice"); }} />}
      </div>
      {via === "voice" && text && <p className="text-xs opacity-70"><span className="ai-pill mr-1">AI</span>Transcribed by AI, check before sending.</p>}
      {msg && <p className={`text-sm ${msg.ok ? "text-safe" : "text-alert"}`}>{msg.t}</p>}
      <p className="text-xs opacity-60">In danger? Use SOS or call 112. Reports are read by people, not acted on automatically.</p>
    </div>
  );
}
