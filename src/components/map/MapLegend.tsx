"use client";
import { useLayoutEffect, useRef, useState } from "react";

export type LegendItem = { key: string; label: string; swatch: string };

/** Short screens (map under ~640 px tall, or a window under ~760 px) get the one-row legend with labels on hover. */
export const LEGEND_COMPACT_MAP_H = 640;
export const LEGEND_COMPACT_WIN_H = 760;
/** Fallback footer inset when the MapLibre attribution is not on the map (matches its default 10 px margin). */
export const LEGEND_ATTRIB_INSET = 10;

type Pos = { left: number; top?: number; bottom?: number };
/**
 * Pure placement: the stacked legend sits below the map toolbar when it fits, otherwise beside it at the bottom;
 * bottom-left without a toolbar. The compact (horizontal) legend always docks at the footer, using `reserve` as the
 * gap from the bottom edge (the same inset as the map attribution).
 */
export function legendPosition(c: { height: number }, bar: { left: number; right: number; bottom: number } | null, legend: { height: number }, reserve = 56, compact = false): Pos {
  if (compact) {
    const overlapsBar = !!bar && bar.bottom > c.height - reserve - legend.height - 8;
    return { left: overlapsBar ? bar!.right + 8 : (bar?.left ?? 12), bottom: reserve };
  }
  if (!bar) return { left: 12, bottom: reserve };
  const top = bar.bottom + 8;
  if (top + legend.height <= c.height - reserve) return { left: bar.left, top };
  return { left: bar.right + 8, bottom: 16 };
}

/**
 * Map legend that sits after the vertical map toolbar (below it, or beside it when there is no room), so the toolbar is
 * never pushed sideways and no gap opens between them. On short screens it turns into a single row of swatches whose
 * labels show on hover or focus, docked at the footer in line with the map attribution.
 */
export function MapLegend({ items, extra, onClose, testId = "map-legend" }: { items: LegendItem[]; extra?: LegendItem[]; onClose?: () => void; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [compact, setCompact] = useState(false);
  const all = [...items, ...(extra ?? [])];

  useLayoutEffect(() => {
    const el = ref.current, box = el?.parentElement;
    if (!el || !box) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const c = box.getBoundingClientRect();
      const small = c.height < LEGEND_COMPACT_MAP_H || window.innerHeight < LEGEND_COMPACT_WIN_H;
      setCompact(small);
      const bar = box.querySelector<HTMLElement>("[data-sc-avoid=map-tools]");
      const b = bar && bar.offsetParent === box ? bar.getBoundingClientRect() : null;
      const r = el.getBoundingClientRect();
      const attrib = box.querySelector<HTMLElement>(".maplibregl-ctrl-attrib");
      const a = attrib?.getBoundingClientRect();
      const inset = a && a.height > 0 ? Math.max(0, Math.round(c.bottom - a.bottom)) : LEGEND_ATTRIB_INSET;
      setPos(legendPosition(
        { height: c.height },
        b ? { left: b.left - c.left, right: b.right - c.left, bottom: b.bottom - c.top } : null,
        { height: r.height },
        small ? inset : 56,
        small,
      ));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(queue);
    ro.observe(box); ro.observe(el);
    let watched: Element | null = null;
    const attach = () => { const bar = box.querySelector("[data-sc-avoid=map-tools]"); if (bar !== watched) { if (watched) ro.unobserve(watched); if (bar) ro.observe(bar); watched = bar; } queue(); };
    const mo = new MutationObserver(attach);
    mo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    attach();
    addEventListener("resize", queue);
    return () => { ro.disconnect(); mo.disconnect(); removeEventListener("resize", queue); if (raf) cancelAnimationFrame(raf); };
  }, []);

  return (
    <div ref={ref} data-sc-avoid="legend" data-testid={testId} data-compact={compact || undefined}
      style={pos ? { left: pos.left, top: pos.top, bottom: pos.bottom } : { left: 12, bottom: 56, visibility: "hidden" }}
      className={`sc-fade absolute z-[40] hidden rounded-xl bg-night/90 text-[11px] text-snow/70 shadow-xl ring-1 ring-line backdrop-blur md:block ${compact ? "px-2 py-1.5" : "px-3 py-2"}`}>
      {compact ? (
        <div className="flex items-center gap-1" role="list" aria-label="Map legend">
          {all.map((it) => (
            <span key={it.key} role="listitem" tabIndex={0} title={it.label} aria-label={it.label} className="group relative grid h-5 w-5 place-items-center rounded-md outline-none hover:bg-fg/10 focus-visible:ring-1 focus-visible:ring-mint">
              <span className={`h-2 w-2 rounded-full ${it.swatch}`} />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-[41] mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-abyss px-1.5 py-0.5 text-[10.5px] text-snow opacity-0 shadow ring-1 ring-line transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">{it.label}</span>
            </span>
          ))}
          {onClose && <button onClick={onClose} className="ml-0.5 px-1 text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button>}
        </div>
      ) : (
        <>
          <div className="mb-1 flex items-center justify-between gap-3"><b className="text-snow/90">Legend</b>{onClose && <button onClick={onClose} className="text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button>}</div>
          {items.map((it) => <div key={it.key} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${it.swatch}`} />{it.label}</div>)}
          {extra?.map((it, i) => <div key={it.key} className={`flex items-center gap-2 ${i === 0 ? "mt-1" : ""}`}><span className={`h-2 w-2 rounded-full ${it.swatch}`} />{it.label}</div>)}
        </>
      )}
    </div>
  );
}
