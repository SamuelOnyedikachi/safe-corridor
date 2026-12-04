/**
 * Kind icons for map entities that used to be bare circles: incidents, alerts, advisories,
 * nearby/warned vehicles and a replay fix. Same teardrop pin family as landmarks (2× canvas, addImage).
 * Parks use parkIcon; private cars and ambulances use the vehicle-icon family in live/icons.ts.
 */
import type { Map as MlMap } from "maplibre-gl";
import { parkIcon } from "@/components/live/icons";

export const ENT_ICON_W = 28;
export const ENT_ICON_H = 36;

/** 24×24 stroke paths (Lucide-style) painted in white on the pin. */
export const ENTITY_ICON: Record<"incident" | "alert" | "advisory" | "nearby" | "replay" | "geofence", { color: string; path: string }> = {
  incident: { color: "#E5484D", path: "M12 3l10 18H2L12 3zM12 10v4M12 17h.01" },
  alert: { color: "#F59E3B", path: "M12 3l10 18H2L12 3zM12 10v4M12 17h.01" },
  advisory: { color: "#F5B841", path: "M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" },
  nearby: { color: "#FF9F43", path: "M12 21s-6-5.5-6-11a6 6 0 0112 0c0 5.5-6 11-6 11zM12 12a2 2 0 100-4 2 2 0 000 4z" },
  replay: { color: "#F5B841", path: "M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z" },
  /** Geofence zone: a hexagon (Lucide "Hexagon"), coloured by zone type. */
  geofence: { color: "#4EA8FF", path: "M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" },
};
/** Geofence pin colours, one per zone type (no-go, restricted, watch, custom). */
export const GEOFENCE_COLORS = ["#E5484D", "#F59E3B", "#4EA8FF", "#A78BFA"] as const;

export type EntityIconKind = keyof typeof ENTITY_ICON;

export function isEntityIconKind(k: string | null | undefined): k is EntityIconKind {
  return !!k && k in ENTITY_ICON;
}

export function entityImageId(kind: EntityIconKind, color?: string): string {
  if (kind === "advisory" && color && /^#[0-9A-Fa-f]{6}$/.test(color)) return `sc-ent-adv-${color.slice(1).toUpperCase()}`;
  if (kind === "geofence" && color && /^#[0-9A-Fa-f]{6}$/.test(color)) return `sc-ent-gf-${color.slice(1).toUpperCase()}`;
  return `sc-ent-${kind}`;
}

export function drawEntityPin(kind: EntityIconKind, opts: { color?: string; pixelRatio?: number } = {}): { width: number; height: number; data: Uint8Array } {
  const pr = opts.pixelRatio ?? 2;
  const w = ENT_ICON_W, h = ENT_ICON_H;
  const c = document.createElement("canvas");
  c.width = w * pr; c.height = h * pr;
  const g = c.getContext("2d")!;
  g.scale(pr, pr);
  const ic = ENTITY_ICON[kind];
  const color = opts.color ?? ic.color;
  const cx = w / 2, cy = 13, r = 10.5, tipY = h - 1;
  const d = tipY - cy;
  const theta = Math.acos(Math.min(0.999, r / d));
  const start = Math.PI / 2 + theta;
  const end = Math.PI / 2 - theta;

  g.beginPath();
  g.moveTo(cx, tipY);
  g.arc(cx, cy, r, start, end, false);
  g.closePath();
  g.fillStyle = color;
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

const DEFAULT_ADV_COLORS = ["#FF5A5F", "#F59E3B", "#F5B841", "#3DDC97", "#4EA8FF", "#F472B6"];

/** (Re)add entity pins and the park building after a style load. Extra advisory colours can be passed in. */
export function ensureEntityImages(map: MlMap, opts?: { dark?: boolean; advisoryColors?: string[] }) {
  for (const kind of Object.keys(ENTITY_ICON) as EntityIconKind[]) {
    const id = entityImageId(kind);
    if (!map.hasImage(id)) map.addImage(id, drawEntityPin(kind), { pixelRatio: 2 });
  }
  const colors = new Set([...(opts?.advisoryColors ?? []), ...DEFAULT_ADV_COLORS].map((c) => c.toUpperCase()).filter((c) => /^#[0-9A-F]{6}$/.test(c)));
  for (const color of colors) {
    const id = entityImageId("advisory", color);
    if (!map.hasImage(id)) map.addImage(id, drawEntityPin("advisory", { color }), { pixelRatio: 2 });
  }
  for (const color of GEOFENCE_COLORS) {
    const id = entityImageId("geofence", color);
    if (!map.hasImage(id)) map.addImage(id, drawEntityPin("geofence", { color }), { pixelRatio: 2 });
  }
  if (!map.hasImage("sc-park-bldg")) {
    map.addImage("sc-park-bldg", parkIcon(opts?.dark ? "#6CB8FF" : "#2563EB", opts?.dark !== false), { pixelRatio: 2 });
  }
}

export const ENTITY_SYMBOL_LAYOUT = {
  "icon-image": ["get", "icon"],
  "icon-anchor": "bottom" as const,
  "icon-allow-overlap": true,
  "icon-ignore-placement": true,
  "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.7, 10, 0.9, 14, 1.05] as unknown[],
};

export const PARK_SYMBOL_LAYOUT = {
  "icon-image": "sc-park-bldg",
  "icon-allow-overlap": true,
  "icon-ignore-placement": false,
  "icon-size": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10, 0.8, 14, 1.05] as unknown[],
};
