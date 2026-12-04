"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Info } from "lucide-react";

/**
 * The one tooltip for the whole site: a small info icon that opens a short note and, where there is one, a "Learn more"
 * link to the matching docs anchor (`doc="finance#settlement"` → /docs/finance#settlement).
 * Opens on hover, keyboard focus or tap; closes on Escape, outside tap, or when focus leaves. Use sparingly: only where
 * losing the explanation could cause a mistake or hide a feature.
 */
export function InfoTip({ text, doc, label = "More information", className = "" }: { text: string; doc?: string; label?: string; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback(() => { clearTimeout(timer.current); setOpen(true); }, []);
  const hide = useCallback((delay = 120) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), delay); }, []);

  useLayoutEffect(() => {
    if (!open || !btn.current || !tip.current) { setPos(null); return; }
    const b = btn.current.getBoundingClientRect(), t = tip.current.getBoundingClientRect();
    const below = b.top - t.height - 10 < 8;
    const left = Math.min(Math.max(8, b.left + b.width / 2 - t.width / 2), innerWidth - t.width - 8);
    setPos({ left, top: below ? b.bottom + 8 : b.top - t.height - 8, below });
  }, [open, text, doc]);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    const away = (e: PointerEvent) => { const n = e.target as Node; if (!btn.current?.contains(n) && !tip.current?.contains(n)) setOpen(false); };
    const move = () => setOpen(false);
    document.addEventListener("keydown", key); document.addEventListener("pointerdown", away);
    addEventListener("scroll", move, true); addEventListener("resize", move);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away); removeEventListener("scroll", move, true); removeEventListener("resize", move); };
  }, [open]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const [slug, anchor] = (doc ?? "").split("#");
  return (
    <span className={`inline-flex align-middle ${className}`} onMouseEnter={show} onMouseLeave={() => hide()}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node) && !tip.current?.contains(e.relatedTarget as Node)) hide(0); }}>
      <button ref={btn} type="button" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined} data-testid="info-tip"
        onClick={() => setOpen((o) => !o)} onFocus={show}
        className="sc-tip-btn grid h-5 w-5 place-items-center rounded-full text-snow/45 transition-colors hover:bg-fg/10 hover:text-snow focus-visible:bg-fg/10 focus-visible:text-snow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint/50">
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div ref={tip} id={id} role="tooltip" data-below={pos?.below ? "true" : undefined} onMouseEnter={show} onMouseLeave={() => hide()}
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden" }}
          className="sc-tip fixed z-[90] w-max max-w-[260px] rounded-xl border border-line bg-panel px-3 py-2 text-left text-xs leading-snug text-snow shadow-2xl">
          <span className="block">{text}</span>
          {slug && <Link href={`/docs/${slug}${anchor ? `#${anchor}` : ""}`} className="mt-1.5 inline-flex items-center gap-1 font-semibold text-mint hover:underline" data-testid="info-tip-learn">Learn more<span aria-hidden>→</span></Link>}
        </div>, document.body)}
    </span>
  );
}
