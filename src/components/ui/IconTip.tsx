"use client";
import { createPortal } from "react-dom";

/**
 * A short hover label for an icon button, portalled so a card's overflow never clips it.
 * In Night it stays the dark pill it always was; in Day it is a white surface with dark text, a light border and a soft shadow.
 * Place it `below` the icon (account menu) so it cannot cover the name and role line, or `above` when the control sits on the
 * bottom edge of the map (the legend).
 */
export function IconTip({ text, x, y, side = "below" }: { text: string; x: number; y: number; side?: "above" | "below" }) {
  if (typeof document === "undefined") return null;
  const left = Math.min(Math.max(x, 8), (typeof innerWidth === "number" ? innerWidth : x) - 8);
  const top = side === "above" ? y - 6 : y + 6;
  return createPortal(
    <span role="tooltip" data-side={side} className={`sc-icon-tip pointer-events-none fixed z-[200] -translate-x-1/2 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] shadow ring-1 ${side === "above" ? "-translate-y-full" : ""}`}
      style={{ left, top }}>{text}</span>,
    document.body,
  );
}
