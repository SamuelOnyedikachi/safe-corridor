export type Box = { left: number; right: number; top: number; bottom: number };

/**
 * How far (px) the vertical draw toolbar must move right so it starts where an overlapping widget panel ends.
 * Only widgets that share vertical space with the toolbar (and its open tool panel) count. `rects` and `bar` are in the
 * same coordinate space (the map container), `base` is the toolbar's resting left offset. When there is no room for the
 * toolbar to the right of the widgets (phones), it stays at the edge and returns 0.
 */
export function toolbarShift({ widgets, bar, containerWidth, base = 12, gap = 12, barWidth = 44 }: {
  widgets: Box[]; bar: { top: number; bottom: number }; containerWidth: number; base?: number; gap?: number; barWidth?: number;
}): number {
  let right = 0;
  for (const w of widgets) {
    if (w.right - w.left <= 0 || w.bottom - w.top <= 0) continue;
    if (w.bottom <= bar.top || w.top >= bar.bottom) continue;
    right = Math.max(right, w.right);
  }
  if (right <= 0) return 0;
  const shift = Math.max(0, Math.round(right + gap - base));
  return base + shift + barWidth + 16 > containerWidth ? 0 : shift;
}
