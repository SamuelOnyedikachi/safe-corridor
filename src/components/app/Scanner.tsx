"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Camera, CircleAlert, CircleCheck } from "lucide-react";

type R = { ok?: string; error?: string };
type Detector = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };

/** Ticket QR scanner: camera via BarcodeDetector where the browser has it, manual entry (ticket link or code) everywhere. */
export function Scanner({ action, label }: { action: (raw: string) => Promise<R>; label: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<"off" | "on" | "unsupported">("off");
  const [raw, setRaw] = useState("");
  const [log, setLog] = useState<(R & { at: number })[]>([]);
  const [pending, start] = useTransition();
  const last = useRef<{ v: string; at: number }>({ v: "", at: 0 });
  const submit = (v: string) => start(async () => { const r = await action(v); setLog((l) => [{ ...r, at: Date.now() }, ...l].slice(0, 8)); if (navigator.vibrate) navigator.vibrate(r.ok ? 80 : [60, 60, 60]); });

  useEffect(() => {
    if (camera !== "on") return;
    const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!BD) { setCamera("unsupported"); return; }
    let stream: MediaStream | null = null, stop = false;
    const det = new BD({ formats: ["qr_code"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream; await video.current.play();
        while (!stop) {
          const codes = await det.detect(video.current).catch(() => []);
          const v = codes[0]?.rawValue;
          if (v && (v !== last.current.v || Date.now() - last.current.at > 4000)) { last.current = { v, at: Date.now() }; submit(v); }
          await new Promise((r) => setTimeout(r, 350));
        }
      } catch { setCamera("unsupported"); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  return (
    <div className="space-y-3" data-testid="scanner">
      {camera === "on" ? (
        <div className="relative overflow-hidden rounded-2xl bg-black ring-1 ring-fg/10">
          <video ref={video} muted playsInline className="aspect-square w-full object-cover" />
          <div className="pointer-events-none absolute inset-[18%] rounded-3xl border-2 border-white/70 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" aria-hidden />
          <button type="button" onClick={() => setCamera("off")} className="btn btn-sm absolute right-3 top-3 bg-black/60 text-white">Close</button>
        </div>
      ) : (
        <button onClick={() => setCamera("on")} className="flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-fg/15 bg-fg/[0.03] px-4 py-8 text-center transition hover:border-mint/50 hover:bg-mint/[0.05]" data-testid="scanner-camera">
          <span className="sc-ico sc-ico-lg tint-mint" aria-hidden><Camera /></span>
          <span className="text-[15px] font-semibold">{label} with camera</span>
          <span className="text-xs text-snow/50">Point the camera at the ticket QR code</span>
        </button>
      )}
      {camera === "unsupported" && <p className="flex items-center gap-2 text-xs text-amber"><CircleAlert className="h-4 w-4 shrink-0" aria-hidden />Camera unavailable. Paste the ticket link or code.</p>}
      <form onSubmit={(e) => { e.preventDefault(); if (raw.trim()) { submit(raw.trim()); setRaw(""); } }} className="flex gap-2">
        <input value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Ticket link or code" className="dark-field flex-1" aria-label="Ticket link or code" />
        <button disabled={pending || !raw.trim()} className="btn btn-soft">Enter</button>
      </form>
      <ul className="space-y-1.5" aria-live="polite">
        {log.map((r) => (
          <li key={r.at} className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-sm ring-1 ${r.ok ? "bg-mint/10 text-mint ring-mint/25" : "bg-alert/10 text-alert ring-alert/30"}`}>
            {r.ok ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1">{r.ok ?? r.error}</span>
            <span className="shrink-0 text-[11px] opacity-70 tabular">{new Date(r.at).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
