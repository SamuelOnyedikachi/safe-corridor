"use client";
import { useLayoutEffect, useRef, useState } from "react";

export type LegendItem = { key: string; label: string; swatch: string };
export type LegendGroup = { id: string; label: string; items: LegendItem[] };

/** Short screens (map under ~640 px tall, or a window under ~760 px) get the one-row legend with labels on hover. */
export const LEGEND_COMPACT_MAP_H = 640;
export const LEGEND_COMPACT_WIN_H = 760;
/** Fallback footer inset when the MapLibre attribution is not on the map (matches its default 10 px margin). */
export const LEGEND_ATTRIB_INSET = 10;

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

function Swatch({ it, hidden, onToggle, compact }: { it: LegendItem; hidden?: boolean; onToggle?: (key: string) => void; compact: boolean }) {
  const tip = hidden ? `Show ${it.label}` : onToggle ? `Hide ${it.label}` : it.label;
  const body = (
    <>
      <span className={`h-2 w-2 rounded-full ${it.swatch} ${hidden ? "opacity-30" : ""}`} />
      {compact && (
        <span className="pointer-events-none absolute bottom-full left-1/2 z-[41] mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-abyss px-1.5 py-0.5 text-[10.5px] text-snow opacity-0 shadow ring-1 ring-line transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">{tip}</span>
      )}
      {!compact && <span className={hidden ? "text-snow/35 line-through" : ""}>{it.label}</span>}
    </>
  );
  const cls = compact
    ? `group relative grid h-5 w-5 place-items-center rounded-md outline-none hover:bg-fg/10 focus-visible:ring-1 focus-visible:ring-mint ${hidden ? "opacity-60" : ""}`
    : `group flex items-center gap-2 rounded-md px-0.5 text-left outline-none hover:bg-fg/10 focus-visible:ring-1 focus-visible:ring-mint ${hidden ? "opacity-70" : ""}`;
  if (!onToggle) return <span role="listitem" tabIndex={0} title={it.label} aria-label={it.label} className={cls}>{body}</span>;
  return (
    <button type="button" role="listitem" title={tip} aria-label={tip} aria-pressed={!hidden} data-legend-key={it.key} onClick={() => onToggle(it.key)} className={cls}>{body}</button>
  );
}

function Tabs({ groups, group, onGroup, compact }: { groups: LegendGroup[]; group: string; onGroup: (id: string) => void; compact: boolean }) {
  return (
    <div className={`flex shrink-0 rounded-md bg-fg/10 p-0.5 ${compact ? "mr-1" : "mb-1.5"}`} role="tablist" aria-label="Legend group">
      {groups.map((g) => (
        <button key={g.id} type="button" role="tab" aria-selected={group === g.id} data-testid={`legend-tab-${g.id}`}
          onClick={() => onGroup(g.id)}
          className={`rounded px-1.5 font-semibold leading-none ${compact ? "py-1 text-[10px]" : "py-1 text-[11px]"} ${group === g.id ? "bg-night text-snow shadow-sm" : "text-snow/50 hover:text-snow/80"}`}>
          {g.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Map legend that sits after the vertical map toolbar (below it, or beside it when there is no room), so the toolbar is
 * never pushed sideways and no gap opens between them. On short screens it turns into a single row of swatches whose
 * labels show on hover or focus, docked at the footer in line with the map attribution.
 * Optional `groups` render a Trip status / Alarms switch; optional `onToggle` makes each swatch a filter.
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
  const [compact, setCompact] = useState(false);
  const [tab, setTab] = useState(group ?? groups?.[0]?.id ?? "");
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
      const small = c.height < LEGEND_COMPACT_MAP_H || window.innerHeight < LEGEND_COMPACT_WIN_H;
      setCompact(small);
      const bar = box.querySelector<HTMLElement>("[data-sc-avoid=map-tools]");
      const b = bar && bar.offsetParent === box ? bar.getBoundingClientRect() : null;
      const r = el.getBoundingClientRect();
      const attrib = box.querySelector<HTMLElement>(".maplibregl-ctrl-attrib");
      const a = attrib?.getBoundingClientRect();
      const inset = a && a.height > 0 ? Math.max(0, Math.round(c.bottom - a.bottom)) : LEGEND_ATTRIB_INSET;
      const dock = box.querySelector<HTMLElement>("[data-sc-avoid=dock], [data-sc-avoid=replay]");
      const d = dock?.getBoundingClientRect();
      const aboveDock = d && d.height > 0 ? Math.max(56, Math.round(c.bottom - d.top) + 8) : 56;
      setPos(legendPosition(
        { height: c.height },
        b ? { left: b.left - c.left, right: b.right - c.left, bottom: b.bottom - c.top } : null,
        { height: r.height },
        small ? inset : aboveDock,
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
  }, [active]);

  const pickGroup = (id: string) => { setTab(id); onGroup?.(id); };

  return (
    <div ref={ref} data-sc-avoid="legend" data-testid={testId} data-compact={compact || undefined} data-group={groups ? active : undefined}
      style={pos ? { left: pos.left, top: pos.top, bottom: pos.bottom } : { left: 12, bottom: 56, visibility: "hidden" }}
      className={`sc-fade absolute z-[40] hidden rounded-xl bg-night/90 text-[11px] text-snow/70 shadow-xl ring-1 ring-line backdrop-blur md:block ${compact ? "px-2 py-1.5" : "px-3 py-2"}`}>
      {compact ? (
        <div className="flex items-center gap-1" role="list" aria-label="Map legend">
          {groups && groups.length > 1 && <Tabs groups={groups} group={active} onGroup={pickGroup} compact />}
          {shown.map((it) => <Swatch key={it.key} it={it} hidden={off.has(it.key)} onToggle={onToggle} compact />)}
          {onClose && <button onClick={onClose} className="ml-0.5 px-1 text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button>}
        </div>
      ) : (
        <>
          <div className="mb-1 flex items-center justify-between gap-3"><b className="text-snow/90">Legend</b>{onClose && <button onClick={onClose} className="text-snow/40 hover:text-snow" aria-label="Hide legend">✕</button>}</div>
          {groups && groups.length > 1 && <Tabs groups={groups} group={active} onGroup={pickGroup} compact={false} />}
          <div role="list" aria-label="Map legend" className="space-y-0.5">
            {shown.map((it) => <Swatch key={it.key} it={it} hidden={off.has(it.key)} onToggle={onToggle} compact={false} />)}
          </div>
        </>
      )}
    </div>
  );
}
