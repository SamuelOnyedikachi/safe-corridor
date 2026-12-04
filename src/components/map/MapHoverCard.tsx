"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { HoverTip } from "@/lib/map/hover";

/** The one hover card for every map: site tokens so Day and Night both stay readable. */
export default function MapHoverCard({ tip }: { tip: HoverTip | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!tip || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setBox({ w: r.width, h: r.height });
  }, [tip]);
  if (!tip) return null;
  const flip = tip.y < box.h + 16;
  const parent = ref.current?.offsetParent as HTMLElement | null;
  const pw = parent?.clientWidth ?? 0;
  const pad = 8;
  const x = pw && box.w ? Math.min(Math.max(pad + box.w / 2, tip.x), pw - pad - box.w / 2) : tip.x;
  const y = tip.y;
  const { model } = tip;
  return (
    <div
      ref={ref}
      role="tooltip"
      data-testid="map-hover"
      className="pointer-events-none absolute z-30 w-max max-w-[260px] rounded-xl border border-line bg-panel/95 px-3 py-2 text-left shadow-2xl backdrop-blur-sm"
      style={{ left: x, top: y, transform: flip ? "translate(-50%, 12px)" : "translate(-50%, calc(-100% - 12px))" }}
    >
      {model.kicker && <p className="text-[10px] font-semibold uppercase tracking-wide text-snow/50">{model.kicker}</p>}
      <div className="flex items-start gap-2">
        {model.icon && (
          <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full" style={{ background: model.icon.color }} aria-hidden>
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d={model.icon.path} /></svg>
          </span>
        )}
        <div className="min-w-0">
          <p className="text-[13px] font-semibold leading-snug text-snow">{model.title}</p>
          {model.rows.map((r, i) => <p key={i} className="text-[11.5px] leading-snug text-snow/70">{r}</p>)}
        </div>
      </div>
    </div>
  );
}
