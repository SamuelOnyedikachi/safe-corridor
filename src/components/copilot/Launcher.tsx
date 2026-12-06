"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { placeLauncher, type Edge, type Rect } from "@/lib/ai/copilotShared";
import { setCopilot, useCopilot } from "./store";

const SIZE = 40;
const TAB = { w: 12, h: 44 };
/**
 * Things the launcher must never cover. When no spot is free for the round badge (long forms on a phone) it shrinks to a
 * slim tab flush with the screen edge, inside the page margin. Pages mark their own floating UI with data-sc-avoid; map controls, toasts, bottom
 * bars, drawers and submit buttons are found by selector.
 */
const AVOID = [
  "[data-sc-avoid]", ".maplibregl-ctrl", ".maplibregl-ctrl-attrib", "[role=status]", "[role=alert]", "[role=dialog]", "[data-toast]",
  "button[type=submit]", "form button:not([type=button])", "input[type=submit]", "nav.fixed", "footer", "aside",
].join(",");
/** Anything a person can click, type into or read: the badge never sits on top of these either (checked near the screen edges only). */
const INTERACTIVE = "a[href], button, input:not([type=hidden]), select, textarea, summary, label, [role=button], [role=link], [role=tab], [contenteditable=true], h1, h2, h3, h4, p, li, td, th, dt, dd, img";
const EDGE_BAND = SIZE + 40;

function safeInsets() {
  const p = document.createElement("div");
  p.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(p);
  const cs = getComputedStyle(p);
  const r = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
  p.remove();
  return r;
}

/** Small round launcher for the assistant. Finds a free spot by itself, can be dragged to another edge, hides when the panel is open. */
export function CopilotLauncher() {
  const st = useCopilot();
  const path = usePathname();
  const [pos, setPos] = useState<{ x: number; y: number; tab?: Edge } | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const me = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);

  const place = useCallback(() => {
    const vw = innerWidth, vh = innerHeight;
    const floating: Rect[] = [], content: Rect[] = [];
    const add = (el: HTMLElement, edgeOnly: boolean) => {
      if (el === me.current || me.current?.contains(el) || el.closest("[data-sc-launcher]") || el.closest("[data-testid=ai-overlay]")) return;
      // Transient menus (the account switcher among them) must not shove the badge up the screen.
      if (el.closest("[data-testid=account-menu], [data-testid=account-switch-panel], [role=menu]")) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return;
      if (edgeOnly && r.left > EDGE_BAND && r.right < vw - EDGE_BAND) return;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0") return;
      (edgeOnly ? content : floating).push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    };
    for (const el of document.querySelectorAll<HTMLElement>(AVOID)) add(el, false);
    for (const el of document.querySelectorAll<HTMLElement>(INTERACTIVE)) add(el, true);
    const inset = safeInsets();
    const p = placeLauncher(st.spot, SIZE, TAB, vw, vh, floating, content, inset);
    setPos(p ? { x: p.x, y: p.y, tab: p.tab ? p.edge : undefined } : null);
  }, [st.spot]);

  useLayoutEffect(() => { place(); }, [place, path, st.open]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(t); t = setTimeout(place, 150); };
    const mo = new MutationObserver(soon);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden"] });
    addEventListener("resize", soon); addEventListener("scroll", soon, true);
    const tick = setInterval(place, 2500);
    return () => { mo.disconnect(); removeEventListener("resize", soon); removeEventListener("scroll", soon, true); clearInterval(tick); clearTimeout(t); };
  }, [place]);

  if (st.open) return null;
  const at = drag ?? pos;
  if (!at) return null;
  const tab = drag ? undefined : pos?.tab;
  return (
    <button ref={me} type="button" data-sc-launcher data-testid="ai-launcher" aria-label="Open the assistant" title="Assistant (drag to move)"
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); moved.current = false; setDrag({ x: at.x, y: at.y }); }}
      onPointerMove={(e) => { if (!drag) return; moved.current ||= Math.abs(e.movementX) + Math.abs(e.movementY) > 1; setDrag({ x: e.clientX - SIZE / 2, y: e.clientY - SIZE / 2 }); }}
      onPointerUp={(e) => {
        if (!drag) return;
        const d = drag; setDrag(null);
        if (!moved.current) { setCopilot({ open: true }); return; }
        const minY = 64, maxY = innerHeight - SIZE - 12;
        setCopilot({ spot: { edge: e.clientX < innerWidth / 2 ? "left" : "right", ratio: Math.min(1, Math.max(0, (d.y - minY) / Math.max(1, maxY - minY))) } });
      }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setCopilot({ open: true }); } }}
      data-mode={tab ? "tab" : "badge"}
      style={{ left: at.x, top: at.y, width: tab ? TAB.w : SIZE, height: tab ? TAB.h : SIZE, touchAction: "none" }}
      className={`sc-pop fixed z-[55] grid place-items-center border border-white/25 bg-safe text-white shadow-[0_2px_8px_rgba(8,16,32,.35)] transition-[transform,box-shadow] hover:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-safe)_30%,transparent),0_4px_12px_rgba(8,16,32,.4)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-safe/40 motion-reduce:transition-none ${tab ? (tab === "right" ? "rounded-l-full" : "rounded-r-full") : "rounded-full hover:-translate-y-0.5"} ${drag ? "cursor-grabbing" : "cursor-pointer"}`}>
      {tab ? <span aria-hidden className="h-4 w-[3px] rounded-full bg-white/85" /> : <Sparkles className="h-[18px] w-[18px]" strokeWidth={2} />}
    </button>
  );
}
