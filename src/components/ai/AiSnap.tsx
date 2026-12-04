"use client";
import { useRef, useState } from "react";
import { AI_LABEL } from "@/lib/ai/shared";
import { fileToJpegDataUrl, fillForm, postJson } from "./client";

type Kind = "ticket" | "id" | "doc";
const COPY: Record<Kind, { button: string; busy: string; help: string }> = {
  ticket: { button: "Snap ticket", busy: "Reading ticket…", help: "Photograph the paper ticket; the form below is filled for you to check." },
  id: { button: "Snap ID", busy: "Reading ID…", help: "Photograph the voter card, licence, passport or NIN slip. The photo is not stored." },
  doc: { button: "Read expiry from document", busy: "Reading document…", help: "Photograph the insurance or roadworthiness certificate." },
};

/**
 * Photo → AI → pre-filled form. Must be rendered inside the <form> it fills. Fills only empty-or-suggested fields the server
 * returns, highlights them and shows the "AI suggested" label. If anything fails the form is simply left for manual entry.
 */
export function AiSnap({ kind, extra, dark = false, className = "" }: { kind: Kind; extra?: Record<string, string>; dark?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; notes: string[] } | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy(true); setMsg(null);
    try {
      const image = await fileToJpegDataUrl(f);
      const r = await postJson<{ fill?: Record<string, string>; notes?: string[]; label?: string }>(`/api/ai/${kind}`, { image, ...extra });
      if (!r.ok) { setMsg({ ok: false, text: r.error ?? "Could not read the photo. Fill the form by hand.", notes: [] }); return; }
      const form = ref.current?.closest("form");
      const res = form ? fillForm(form, r.fill ?? {}, kind) : { filled: [], skipped: Object.keys(r.fill ?? {}), kept: [] as string[] };
      const visible = res.filled.filter((n) => !["tripId", "aiAssisted"].includes(n));
      setMsg({ ok: true, text: visible.length ? `${r.label ?? AI_LABEL}: ${visible.length} field${visible.length === 1 ? "" : "s"} filled.` : res.kept.length ? `${r.label ?? AI_LABEL}: nothing changed.` : "Nothing usable was read. Fill the form by hand.", notes: [...(res.kept.length ? [`Kept what was already in ${res.kept.length} field${res.kept.length === 1 ? "" : "s"} (${res.kept.join(", ")}); compare with the photo.`] : []), ...(r.notes ?? [])] });
    } catch { setMsg({ ok: false, text: "Could not read the photo. Fill the form by hand.", notes: [] }); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }

  const tone = dark ? "bg-amber/10 text-amber ring-amber/30" : "bg-amber/10 text-snow ring-amber/40";
  return (
    <div ref={ref} className={`rounded-lg p-3 ring-1 ${tone} ${className}`} data-ai-snap={kind}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`btn btn-sm ${dark ? "btn-ghost" : "btn-ink"}`} disabled={busy} onClick={() => input.current?.click()}>
          <span aria-hidden>✦</span> {busy ? COPY[kind].busy : COPY[kind].button}
        </button>
        <span className="text-xs opacity-70">{COPY[kind].help}</span>
        <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      </div>
      {msg && (
        <div className="mt-2 text-xs" role="status">
          <p className={msg.ok ? "font-semibold" : "font-semibold text-alert"}>{msg.ok && <span className="ai-pill mr-1">AI</span>}{msg.text}</p>
          {msg.notes.map((n, i) => <p key={i} className="mt-1 opacity-80">{n}</p>)}
        </div>
      )}
    </div>
  );
}
