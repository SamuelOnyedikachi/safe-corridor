"use client";
import { useEffect, useRef, useState, useTransition } from "react";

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
        <div className="overflow-hidden rounded-2xl bg-black ring-1 ring-white/10"><video ref={video} muted playsInline className="aspect-square w-full object-cover" /></div>
      ) : (
        <button onClick={() => setCamera("on")} className="btn btn-mint w-full">{label} with camera</button>
      )}
      {camera === "unsupported" && <p className="text-xs text-amber">Camera scanning is not available in this browser. Type or paste the ticket link or code below.</p>}
      <form onSubmit={(e) => { e.preventDefault(); if (raw.trim()) { submit(raw.trim()); setRaw(""); } }} className="flex gap-2">
        <input value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Ticket link or code" className="dark-field flex-1" aria-label="Ticket link or code" />
        <button disabled={pending || !raw.trim()} className="btn btn-ghost">Enter</button>
      </form>
      <ul className="space-y-1.5" aria-live="polite">
        {log.map((r) => <li key={r.at} className={`rounded-xl px-3 py-2 text-sm ${r.ok ? "bg-safe/15 text-safe" : "bg-alert/15 text-alert"}`}>{r.ok ?? r.error}</li>)}
      </ul>
    </div>
  );
}
