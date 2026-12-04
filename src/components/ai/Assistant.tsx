"use client";
import { useState } from "react";
import { ASSISTANT_LANGS } from "@/lib/ai/shared";
import { postJson } from "./client";
import { VoiceButton } from "./Voice";

type Msg = { from: "me" | "bot"; text: string; offerReport?: boolean; tripId?: string | null; lang?: string; reportText?: string; sent?: string };
const STARTERS = ["Where is my bus?", "Motor don reach where?", "Ina motata take?", "Níbo ni ọkọ̀ mi wà?", "Ebee ka ụgbọ m nọ?", "The driver is driving dangerously"];

/** Passenger assistant chat (English, Pidgin, Hausa, Yoruba, Igbo). Bus status is the public delayed status for the passenger's own trips only. */
export function Assistant({ voice }: { voice: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ from: "bot", text: `Hello! Ask where your bus is, or tell me about a problem. I understand ${Object.values(ASSISTANT_LANGS).join(", ")}.` }]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  async function ask(q: string) {
    const m = q.trim();
    if (!m) return;
    setMsgs((x) => [...x, { from: "me", text: m }]); setText(""); setBusy(true);
    const r = await postJson<{ reply?: string; offerReport?: boolean; tripId?: string | null; lang?: string; ai?: boolean }>("/api/ai/assistant", { message: m });
    setBusy(false);
    setMsgs((x) => [...x, r.ok ? { from: "bot", text: r.reply ?? "", offerReport: r.offerReport, tripId: r.tripId, lang: r.lang, reportText: m } : { from: "bot", text: r.error ?? "I am not available right now. For help call 112, or use the SOS tab." }]);
  }
  async function report(i: number) {
    const m = msgs[i]!;
    const r = await postJson<{ message?: string }>("/api/ai/report", { text: m.reportText, via: "assistant", tripId: m.tripId, lang: m.lang });
    setMsgs((x) => x.map((y, k) => (k === i ? { ...y, offerReport: false, sent: r.ok ? r.message ?? "Sent." : r.error ?? "Could not send." } : y)));
  }
  return (
    <div className="grid gap-3" data-ai="assistant">
      <div className="grid gap-2">
        {msgs.map((m, i) => (
          <div key={i} className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-sm ${m.from === "me" ? "ml-auto bg-white/15" : "bg-white/[0.06] ring-1 ring-white/10"}`}>
            {m.text}
            {m.offerReport && <div className="mt-2"><button type="button" className="btn btn-sm btn-alert" onClick={() => report(i)}>Send report</button></div>}
            {m.sent && <p className="mt-1 text-xs text-safe">{m.sent}</p>}
          </div>
        ))}
        {busy && <div className="w-16 rounded-2xl bg-white/[0.06] px-3 py-2 text-sm">…</div>}
      </div>
      <div className="flex flex-wrap gap-1.5">{STARTERS.map((s) => <button key={s} type="button" onClick={() => ask(s)} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-xs ring-1 ring-white/10">{s}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} className="dark-field flex-1" placeholder="Type your message…" />
        <button className="btn btn-sm btn-ink" disabled={busy}>Send</button>
      </form>
      {voice && <VoiceButton dark onText={(t) => setText(t)} />}
      <p className="text-xs text-snow/50"><span className="ai-pill mr-1">AI</span>Answers are AI generated. Bus positions are delayed and town level only. Emergency: 112.</p>
    </div>
  );
}
