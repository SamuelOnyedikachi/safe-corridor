/** Top-down vehicle icons drawn on a canvas (no image files), pointing north so MapLibre can rotate them by heading. */
export const STATUS_COLOR: Record<string, string> = {
  on_route: "#3DDC97", delayed: "#F5B841", boarding: "#6CB8FF", arrived: "#8B95A7",
  alert: "#FF5A5F", warn: "#F5B841", stale: "#8B95A7",
};
export const KIND_SIZE: Record<string, [number, number]> = { coach: [15, 40], bus: [15, 34], minibus: [13, 28], car: [11, 21], truck: [15, 38] };
export const KINDS = Object.keys(KIND_SIZE);
export const kindKey = (k: string) => (KIND_SIZE[k] ? k : "bus");

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export function vehicleIcon(kind: string, color: string) {
  const S = 48, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d")!;
  const [w, h] = KIND_SIZE[kindKey(kind)];
  const x = (S - w) / 2, y = (S - h) / 2, r = kind === "car" ? 4 : 3.5;
  g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 4; g.shadowOffsetY = 1;
  rr(g, x - 1.5, y - 1.5, w + 3, h + 3, r + 1.5); g.fillStyle = "#07101F"; g.fill();
  g.shadowColor = "transparent";
  rr(g, x, y, w, h, r); g.fillStyle = color; g.fill();
  // windscreen (front = top), rear window and a roof line
  g.fillStyle = "rgba(7,16,31,.78)";
  rr(g, x + 2, y + 2.5, w - 4, Math.max(4, h * 0.14), 2); g.fill();
  rr(g, x + 2.5, y + h - 4.5, w - 5, 2.5, 1.2); g.fill();
  g.fillStyle = "rgba(255,255,255,.28)";
  g.fillRect(x + w / 2 - 0.75, y + h * 0.28, 1.5, h * 0.52);
  return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
}

/** Side-view illustration for the detail panel, in place of a photo. */
export function vehicleSvg(kind: string, color: string) {
  const k = kindKey(kind);
  const long = k === "coach" || k === "truck" ? 1 : k === "bus" ? 0.86 : k === "minibus" ? 0.7 : 0.55;
  const W = 220 * long, x0 = (240 - W) / 2, top = k === "car" ? 46 : 26, H = 74 - top + (k === "car" ? 0 : 0);
  const wins = Math.max(2, Math.round(W / 34));
  const win = Array.from({ length: wins }, (_, i) => `<rect x="${x0 + 14 + i * ((W - 34) / wins)}" y="${top + 8}" width="${(W - 34) / wins - 5}" height="${Math.min(18, H * 0.38)}" rx="3" fill="#0B1426" opacity=".82"/>`).join("");
  return `<svg viewBox="0 0 240 100" xmlns="http://www.w3.org/2000/svg"><ellipse cx="120" cy="88" rx="${W / 2 + 6}" ry="5" fill="#000" opacity=".35"/><rect x="${x0}" y="${top}" width="${W}" height="${H + 8}" rx="${k === "car" ? 14 : 9}" fill="${color}"/><rect x="${x0 + W - 22}" y="${top + 8}" width="16" height="${Math.min(22, H * 0.45)}" rx="3" fill="#0B1426" opacity=".9"/>${win}<rect x="${x0}" y="${top + H - 4}" width="${W}" height="5" fill="#07101F" opacity=".35"/><circle cx="${x0 + 30}" cy="${top + H + 9}" r="10" fill="#0B1426"/><circle cx="${x0 + 30}" cy="${top + H + 9}" r="4" fill="#8B95A7"/><circle cx="${x0 + W - 32}" cy="${top + H + 9}" r="10" fill="#0B1426"/><circle cx="${x0 + W - 32}" cy="${top + H + 9}" r="4" fill="#8B95A7"/></svg>`;
}

/**
 * Hover heading chevron: a tiny open "^" drawn with a 1 px line (2 px canvas at pixelRatio 2), pointing north so the
 * symbol layer can rotate it by the vehicle's heading. Drawn with a soft halo so it reads on light and dark maps.
 */
export function chevronIcon(color = "#E8EEF6", halo = "rgba(7,16,31,.55)") {
  const S = 32, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.lineCap = "round"; g.lineJoin = "round";
  const path = () => { g.beginPath(); g.moveTo(9, 20); g.lineTo(16, 12); g.lineTo(23, 20); };
  g.strokeStyle = halo; g.lineWidth = 4; path(); g.stroke();
  g.strokeStyle = color; g.lineWidth = 2; path(); g.stroke();
  return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
}

/** Realistic park marker: a small building with a bus bay roof, for the control room's "realistic" marker style. */
export function parkIcon(color = "#4EA8FF", dark = true) {
  const S = 40, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 3; g.shadowOffsetY = 1;
  rr(g, 7, 12, 26, 20, 3); g.fillStyle = dark ? "#0B1426" : "#ffffff"; g.fill();
  g.shadowColor = "transparent";
  g.beginPath(); g.moveTo(5, 14); g.lineTo(20, 5); g.lineTo(35, 14); g.closePath(); g.fillStyle = color; g.fill();
  g.fillStyle = color; rr(g, 9, 14, 22, 16, 2); g.globalAlpha = 0.22; g.fill(); g.globalAlpha = 1;
  g.fillStyle = color; for (const x of [11, 18, 25]) rr(g, x, 17, 4.5, 5, 1), g.fill();
  rr(g, 17, 24, 6, 8, 1); g.fill();
  g.strokeStyle = color; g.lineWidth = 1.5; rr(g, 7, 12, 26, 20, 3); g.stroke();
  return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
}

/** Distinct blue used for a private traveller's car, so it is not mistaken for an operator vehicle. */
export const PRIVATE_COLOR = "#4EA8FF";
export const PRIVATE_ICON_ID = "veh-car-private";
/** Ambulance units: a slightly wider van with a roof cross, in a muted medical rose. */
export const AMBULANCE_COLOR = "#F472B6";
export const AMBULANCE_ICON_ID = "veh-ambulance";

/** Top-down ambulance: same family as the operator vehicles, with a white cross on the roof. */
export function ambulanceIcon(color = AMBULANCE_COLOR) {
  const S = 48, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d")!;
  const w = 16, h = 32, x = (S - w) / 2, y = (S - h) / 2, r = 3.5;
  g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 4; g.shadowOffsetY = 1;
  rr(g, x - 1.5, y - 1.5, w + 3, h + 3, r + 1.5); g.fillStyle = "#07101F"; g.fill();
  g.shadowColor = "transparent";
  rr(g, x, y, w, h, r); g.fillStyle = color; g.fill();
  g.fillStyle = "rgba(7,16,31,.78)";
  rr(g, x + 2, y + 2.5, w - 4, Math.max(4, h * 0.14), 2); g.fill();
  rr(g, x + 2.5, y + h - 4.5, w - 5, 2.5, 1.2); g.fill();
  // Roof cross
  g.fillStyle = "#FFFFFF";
  const cx = S / 2, cy = S / 2 + 1;
  g.fillRect(cx - 1.25, cy - 5.5, 2.5, 11);
  g.fillRect(cx - 4.5, cy - 1.25, 9, 2.5);
  return { width: S, height: S, data: new Uint8Array(g.getImageData(0, 0, S, S).data.buffer) };
}

export function colorKeyOf(v: { state?: string | null; status?: string | null }): string {
  const s = v.state && v.state !== "ok" ? v.state : (v.status ?? "on_route");
  return STATUS_COLOR[s] ? s : "on_route";
}

/** Image id for a vehicle on the map: private cars are always the blue car; ambulances use the ambulance sprite. */
export function mapVehicleIconId(v: { private?: boolean; kind?: string | null; status?: string | null; state?: string | null }): string {
  if (v.private) return PRIVATE_ICON_ID;
  if ((v.kind ?? "").toLowerCase() === "ambulance") return AMBULANCE_ICON_ID;
  return `veh-${kindKey(v.kind ?? "bus")}-${colorKeyOf(v)}`;
}

/**
 * Map label under a vehicle. Private trips stay masked on the canvas ("Private trip") even when staff may see a plate in the hover card or panel.
 */
export function mapVehicleLabel(v: { private?: boolean; plate?: string | null; code?: string | null }): string {
  if (v.private) return "Private trip";
  return v.code ?? v.plate ?? "Vehicle";
}

/** Register operator-vehicle, private-car and ambulance sprites. Safe to call again after a style switch. */
export function ensureVehicleImages(map: { hasImage: (id: string) => boolean; addImage: (id: string, img: { width: number; height: number; data: Uint8Array }, opts?: { pixelRatio?: number }) => void }) {
  for (const k of KINDS) {
    for (const [ck, col] of Object.entries(STATUS_COLOR)) {
      const id = `veh-${k}-${ck}`;
      if (!map.hasImage(id)) map.addImage(id, vehicleIcon(k, col), { pixelRatio: 2 });
    }
  }
  if (!map.hasImage(PRIVATE_ICON_ID)) map.addImage(PRIVATE_ICON_ID, vehicleIcon("car", PRIVATE_COLOR), { pixelRatio: 2 });
  if (!map.hasImage(AMBULANCE_ICON_ID)) map.addImage(AMBULANCE_ICON_ID, ambulanceIcon(), { pixelRatio: 2 });
}
