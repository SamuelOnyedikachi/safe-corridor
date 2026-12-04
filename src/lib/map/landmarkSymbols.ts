/**
 * Landmark symbols for MapLibre: the same kind glyphs as LandmarkIcon, painted onto a small coloured pin
 * (2× canvas, added with addImage) plus a name label under the point. A symbol layer stays cheap at a few thousand places.
 */
import type { FilterSpecification, Map as MlMap, ExpressionSpecification } from "maplibre-gl";
import { LANDMARK_ICON, LANDMARK_KINDS, isLandmarkKind, type LandmarkKind } from "@/lib/landmarkKinds";

export const LM_IMAGE_PREFIX = "sc-lm-";
const KINDS = Object.keys(LANDMARK_KINDS) as LandmarkKind[];

/** CSS pixels of the pin sprite (canvas is 2×). The tip sits at the bottom centre (icon-anchor: bottom). */
export const LM_ICON_W = 28;
export const LM_ICON_H = 36;

export function landmarkImageId(kind: string, selected = false): string {
  const k = isLandmarkKind(kind) ? kind : "other";
  return selected ? `${LM_IMAGE_PREFIX}${k}-sel` : `${LM_IMAGE_PREFIX}${k}`;
}

/** MapLibre match: feature.lmKind → image id. Selected pins use the -sel sprite (a light ring). */
export function landmarkIconExpr(selected = false): ExpressionSpecification {
  const fallback = landmarkImageId("other", selected);
  const pairs = KINDS.flatMap((k) => [k, landmarkImageId(k, selected)]);
  return ["match", ["coalesce", ["get", "lmKind"], "other"], ...pairs, fallback] as unknown as ExpressionSpecification;
}

export function landmarkFeatureProps(name: string, kind: string, selected = false): { label: string; lmKind: LandmarkKind; sel: 0 | 1 } {
  return { label: name, lmKind: isLandmarkKind(kind) ? kind : "other", sel: selected ? 1 : 0 };
}

/** StyleImageInterface-shaped bitmap for map.addImage. */
export function drawLandmarkIcon(kind: string, opts: { selected?: boolean; pixelRatio?: number } = {}): { width: number; height: number; data: Uint8Array } {
  const pr = opts.pixelRatio ?? 2;
  const w = LM_ICON_W, h = LM_ICON_H;
  const c = document.createElement("canvas");
  c.width = w * pr; c.height = h * pr;
  const g = c.getContext("2d")!;
  g.scale(pr, pr);
  const ic = LANDMARK_ICON[isLandmarkKind(kind) ? kind : "other"];
  const cx = w / 2, cy = 13, r = 10.5, tipY = h - 1;
  const d = tipY - cy;
  const theta = Math.acos(Math.min(0.999, r / d));
  const start = Math.PI / 2 + theta;
  const end = Math.PI / 2 - theta;

  const pin = () => {
    g.beginPath();
    g.moveTo(cx, tipY);
    g.arc(cx, cy, r, start, end, false);
    g.closePath();
  };

  if (opts.selected) {
    g.save();
    g.lineJoin = "round";
    pin();
    g.strokeStyle = "#FFFFFF";
    g.lineWidth = 4;
    g.stroke();
    g.restore();
  }

  pin();
  g.fillStyle = ic.color;
  g.strokeStyle = "rgba(7,16,31,.85)";
  g.lineWidth = 1.2;
  g.lineJoin = "round";
  g.fill();
  g.stroke();

  g.save();
  const glyph = 15;
  g.translate(cx - glyph / 2, cy - glyph / 2);
  g.scale(glyph / 24, glyph / 24);
  g.strokeStyle = "#FFFFFF";
  g.lineWidth = 2.2;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.stroke(new Path2D(ic.path));
  g.restore();

  const img = g.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: new Uint8Array(img.data.buffer) };
}

/** (Re)add every kind, including the selected ring variant, after a style load. */
export function ensureLandmarkImages(map: MlMap) {
  for (const kind of KINDS) {
    for (const sel of [false, true]) {
      const id = landmarkImageId(kind, sel);
      if (!map.hasImage(id)) map.addImage(id, drawLandmarkIcon(kind, { selected: sel, pixelRatio: 2 }), { pixelRatio: 2 });
    }
  }
}

export function landmarkLabelPaint(dark: boolean): { "text-color": string; "text-halo-color": string; "text-halo-width": number } {
  return {
    "text-color": dark ? "#F4F6F8" : "#14213A",
    "text-halo-color": dark ? "#07101F" : "#FFFFFF",
    "text-halo-width": 1.6,
  };
}

const sel = (yes: unknown, no: unknown) => ["case", ["==", ["get", "sel"], 1], yes, no];

/** Shared symbol layout: icon + name under the pin. Crowded labels hide; the selected one always stays. */
export function landmarkSymbolLayout(): Record<string, unknown> {
  return {
    "icon-image": sel(landmarkIconExpr(true), landmarkIconExpr(false)),
    "icon-anchor": "bottom",
    "icon-size": sel(1.15, 1),
    "icon-padding": 2,
    "icon-allow-overlap": sel(true, false),
    "icon-ignore-placement": sel(true, false),
    "icon-optional": false,
    "text-field": ["coalesce", ["get", "label"], ""],
    "text-size": 11,
    "text-font": ["Noto Sans Regular"],
    "text-anchor": "top",
    "text-offset": [0, 0.2],
    "text-padding": 2,
    "text-optional": sel(false, true),
    "text-allow-overlap": sel(true, false),
    "text-ignore-placement": sel(true, false),
    "text-max-width": 9,
    "symbol-sort-key": sel(1, 0),
  };
}

export function landmarkSymbolLayerIds(id: string): string[] { return [id, `${id}-sel`]; }

const symbolLayout = (selected: boolean): Record<string, unknown> => ({
  "icon-image": landmarkIconExpr(selected),
  "icon-anchor": "bottom",
  "icon-size": selected ? 1.15 : 0.92,
  "icon-padding": 2,
  "icon-allow-overlap": selected,
  "icon-ignore-placement": selected,
  "icon-optional": false,
  "text-field": ["coalesce", ["get", "label"], ""],
  "text-size": selected ? 11 : 10.5,
  "text-font": ["Noto Sans Regular"],
  "text-anchor": "top",
  "text-offset": [0, 0.2],
  "text-padding": 2,
  "text-optional": !selected,
  "text-allow-overlap": selected,
  "text-ignore-placement": selected,
  "text-max-width": 9,
  "symbol-sort-key": selected ? 1 : 0,
});

/** Add (or skip if already present) symbol layers for landmarks in `source`. Selected pins use a sibling `-sel` layer. */
export function addLandmarkSymbolLayer(map: MlMap, opts: { id: string; source: string; dark: boolean; filter?: FilterSpecification }) {
  ensureLandmarkImages(map);
  const paint = (selected: boolean) => ({
    ...landmarkLabelPaint(opts.dark),
    "text-opacity": selected ? 1 : (["step", ["zoom"], 0, 8, 1] as unknown as number),
    "icon-opacity": selected ? 1 : 0.82,
  });
  const and = (sel: 0 | 1): FilterSpecification => {
    const selF: FilterSpecification = sel ? ["==", ["get", "sel"], 1] : ["!=", ["get", "sel"], 1];
    return opts.filter ? (["all", opts.filter, selF] as FilterSpecification) : selF;
  };
  if (!map.getLayer(opts.id)) {
    map.addLayer({
      id: opts.id, type: "symbol", source: opts.source,
      filter: and(0),
      layout: symbolLayout(false) as never,
      paint: paint(false) as never,
    });
  }
  const sid = `${opts.id}-sel`;
  if (!map.getLayer(sid)) {
    map.addLayer({
      id: sid, type: "symbol", source: opts.source,
      filter: and(1),
      layout: symbolLayout(true) as never,
      paint: paint(true) as never,
    });
  }
}
