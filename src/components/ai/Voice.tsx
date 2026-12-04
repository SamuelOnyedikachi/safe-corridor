"use client";
import { useRef, useState } from "react";
import { postJson, recorder } from "./client";

/** Record a voice note (up to 60 s) and get the transcript back for the person to check. */
export function VoiceButton({ onText, dark = false }: { onText: (t: string) => void; dark?: boolean }) {
  const rec = useRef<ReturnType<typeof recorder> | null>(null);
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [err, setErr] = useState<string | null>(null);
  async function finish(data: string | null) {
    if (!data) { setState("idle"); return; }
    setState("busy");
    const r = await postJson<{ text?: string }>("/api/ai/transcribe", { audio: data });
    setState("idle");
    if (r.ok && r.text) onText(r.text); else setErr(r.error ?? "Could not transcribe. Type it instead.");
  }
  async function toggle() {
    setErr(null);
    if (state === "rec") { finish(await rec.current!.stop()); return; }
    try {
      rec.current = recorder(60);
      rec.current.onResult((d) => finish(d));
      await rec.current.start();
      setState("rec");
    } catch { setErr("Microphone not available. Type it instead."); setState("idle"); }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={toggle} disabled={state === "busy"} className={`btn btn-sm ${state === "rec" ? "btn-alert" : dark ? "btn-ghost" : "btn-ghost"}`}>
        {state === "rec" ? "■ Stop" : state === "busy" ? "Transcribing…" : "🎙 Speak"}
      </button>
      {err && <span className="text-xs text-alert">{err}</span>}
    </span>
  );
}
