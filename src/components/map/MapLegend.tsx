"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type LegendItem = { key: string; label: string; swatch: string };
export type LegendGroup = { id: string; label: string; items: LegendItem[] };

/** Shared with the Map/Filters dock (`bottom-[34px]`): 8 px above the 26 px footer. */
export const LEGEND_BOTTOM = 34;
/** Gap between the legend and the dock when the pill has to wrap up a row. */
export const LEGEND_GAP = 8;
/** Space reserved under the widget column so cards never sit on the legend. */
export const LEGEND_WIDGET_BOTTOM = 80;

export const TRIP_STATUS_ITEMS: LegendItem[] = [
  { key: "on_route", label: "On route", swatch: "bg-mint" },
  { key: "delayed", label: "Running late", swatch: "bg-amber" },
  { key: "boarding", label: "At the park", swatch: "bg-sky" },
  { key: "arrived", label: "Arrived", swatch: "bg-mute" },
];

export const ALARM_ITEMS: LegendItem[] = [
  { key: "ok", label: "Normal", swatch: "bg-safe" },
  { key: "warn", label: "Warning", swatch: "bg-amber" },
  { key: "alert", label: "Alarm", swatch: "bg-alert" },
  { key: "stale", label: "No signal", swatch: "bg-mute" },
  { key: "incident", label: "Incident", swatch: "bg-alert ring-2 ring-alert/30" },
];

export type TripLegendStatus = "boarding" | "on_route" | "delayed" | "arrived";

/** Map a control-room trip to the live map's trip-status keys (on route, running late, at the park, arrived). */
export function tripLegendStatus(t: { status: string; progress?: number | null; departedAt?: string | null; expectedMinutes?: number | null }, now = Date.now()): TripLegendStatus {
  if (t.status === "boarding" || t.status === "scheduled") return "boarding";
  if (t.status === "arrived" || t.status === "cancelled") return "arrived";
  const dur = Math.max(1, t.expectedMinutes ?? 0);
  const departed = t.departedAt ? Date.parse(t.departedAt) : 0;
  const expected = departed ? (now - departed) / 60_000 / dur : 0;
  const progress = t.progress ?? 0;
  if (progress < expected - 0.12 || expected > 1.15) return "delayed";
  return "on_route";
}

type Pos = { left: number; bottom: number };

/**
 * Horizontal pill at the map's left inset (12 px), on the same bottom baseline as the dock (`reserve`).
 * The control-room sidebar lives outside the map, so 12 px is already just right of an open sidebar and
 * near the screen edge when it is collapsed. If the pill would overlap the dock, it wraps up above it.
 */
export function legendPosition(
  box: { width: number; height: number },
  dock: { left: number; top: number; right: number; bottom: number } | null,
  legend: { width: number; height: number },
  reserve = LEGEND_BOTTOM,
  gap = LEGEND_GAP,
): Pos {
  const left = 12;
  if (dock && legend.width > 0 && left + legend.width + gap > dock.left) {
    return { left, bottom: Math.round(box.height - dock.top + gap) };
  }
  return { left, bottom: reserve };
}

function Tabs({ groups, group, onGroup }: { groups: LegendGroup[]; group: string; onGroup: (id: string) => void }) {
  return (
    <div className="mr-1 flex shrink-0 rounded-md bg-fg/10 p-0.5" role="tablist" aria-label="Legend group">
      {groups.map((g) => (
        <button key={g.id} type="button" role="tab" aria-selected={group === g.id} data-testid={`legend-tab-${g.id}`}
          onClick={() => onGroup(g.id)}
          className={`rounded px-1.5 py-1 text-[10px] font-semibold leading-none ${group === g.id ? "bg-night text-snow shadow-sm" : "text-snow/50 hover:text-snow/80"}`}>
          {g.label}
        </button>
      ))}
    </div>
  );
}

function Swatch({ it, hidden, onToggle, onTip }: {
  it: LegendItem; hidden?: boolean; onToggle?: (key: string) => void;
  onTip: (text: string | null, el: HTMLElement | null) => void;
}) {
  const tip = hidden ? `Show ${it.label}` : onToggle ? `Hide ${it.label}` : it.label;
  const show = (el: HTMLElement) => onTip(tip, el);
  const hide = () => onTip(null, null);
  const cls = `grid h-5 w-5 place-items-center rounded-md outline-none hover:bg-fg/10 focus-visible:ring-1 focus-visible:ring-mint ${hidden ? "opacity-60" : ""}`;
  const body = <span className={`h-2 w-2 rounded-full ${it.swatch} ${hidden ? "opacity-30" : ""}`} />;
  if (!onToggle) {
    return (
      <span role="listitem" tabIndex={0} title={it.label} aria-label={it.label} className={cls}
        onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={hide} onFocus={(e) => show(e.currentTarget)} onBlur={hide}>{body}</span>
    );
  }
  return (
    <button type="button" role="listitem" title={tip} aria-label={tip} aria-pressed={!hidden} data-legend-key={it.key}
      onClick={() => onToggle(it.key)} className={cls}
      onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={hide} onFocus={(e) => show(e.currentTarget)} onBlur={hide}>{body}</button>
  );
}

/**
 * Always-horizontal map legend: a pill of group tabs (control room), coloured dots and a close button, docked at the
 * left of the map on the same baseline as the Map/Filters dock. Labels appear in a high z-index portal so they are
 * never hidden behind the dock. Optional `groups` render a Trip status / Alarms switch; `onToggle` makes each dot a filter.
 */
export function MapLegend({
  items, extra, groups, group, onGroup, hidden = [], onToggle, onClose, testId = "map-legend",
}: {
  items?: LegendItem[]; extra?: LegendItem[];
  groups?: LegendGroup[]; group?: string; onGroup?: (id: string) => void;
  hidden?: readonly string[]; onToggle?: (key: string) => void;
  onClose?: () => void; testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [tab, setTab] = useState(group ?? groups?.[0]?.id ?? "");
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const active = group ?? tab;
  const off = new Set(hidden);
  const shown: LegendItem[] = groups
    ? (groups.find((g) => g.id === active)?.items ?? groups[0]?.items ?? [])
    : [...(items ?? []), ...(extra ?? [])];

  useLayoutEffect(() => {
    const el = ref.current, box = el?.parentElement;
    if (!el || !box) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const c = box.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const dockEl = box.querySelector<HTMLElement>("[data-sc-avoid=dock], [data-sc-avoid=replay]");
      const d = dockEl ? dockEl.getBoundingClientRect() : null;
      const dock = d && d.width > 0
        ? { left: d.left - c.left, top: d.top - c.top, right: d.right - c.left, bottom: d.bottom - c.top }
        : null;
      const reserve = d && d.height > 0 ? Math.max(LEGEND_BOTTOM, Math.round(c.bottom - d.bottom)) : LEGEND_BOTTOM;
      setPos(legendPosition(
        { width: c.width, height: c.height },
        dock,
        { width: r.width, height: r.height },
        reserve,
      ));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(queue);
    ro.observe(box); ro.observe(el);
    let watched: Element | null = null;
    const attach = () => {
      const dock = box.querySelector("[data-sc-avoid=dock], [data-sc-avoid=replay]");
      if (dock !== watched) { if (watched) ro.unobserve(watched); if (dock) ro.observe(dock); watched = dock; }
      queue();
    };
    const mo = new MutationObserver(attach);
    mo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
    attach();
    addEventListener("resize", queue);
    return () => { ro.disconnect(); mo.disconnect(); removeEventListener("resize", queue); if (raf) cancelAnimationFrame(raf); };
  }, [active, shown.length]);

  const pickGroup = (id: string) => { setTab(id); onGroup?.(id); };
  const onTip = (text: string | null, el: HTMLElement | null) => {
    if (!text || !el) { setTip(null); return; }
    const r = el.getBoundingClientRect();
    setTip({ text, x: r.left + r.width / 2, y: r.top });
  };

  return (
    <>
      <div ref={ref} data-sc-avoid="legend" data-testid={testId} data-compact="" data-group={groups ? active : undefined}
        style={pos ? { left: pos.left, bottom: pos.bottom } : { left: 12, bottom: LEGEND_BOTTOM, visibility: "hidden" }}
        className="sc-fade absolute z-[40] hidden rounded-xl bg-night/90 px-2 py-1.5 text-[11px] text-snow/70 shadow-xl ring-1 ring-line backdrop-blur md:block">
        <div className="flex items-center gap-1" role="list" aria-label="Map legend">
          {groups && groups.length > 1 && <Tabs groups={groups} group={active} onGroup={pickGroup} />}
          {shown.map((it) => <Swatch key={it.key} it={it} hidden={off.has(it.key)} onToggle={onToggle} onTip={onTip} />)}
          {onClose && <button onClick={onClose} className="ml-0.5 px-1 text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button>}
        </div>
      </div>
      {tip && typeof document !== "undefined" && createPortal(
        <span role="tooltip" className="pointer-events-none fixed z-[200] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-abyss px-1.5 py-0.5 text-[10.5px] text-snow shadow ring-1 ring-line"
          style={{ left: tip.x, top: tip.y - 6 }}>{tip.text}</span>,
        document.body,
      )}
    </>
  );
}
