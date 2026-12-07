/**
 * Vehicle markers must never sit on top of each other, in any state.
 *
 * Below CLUSTER_BELOW_ZOOM: screen-space clusters (a count badge, coloured by the worst status). Clicking one zooms to
 * the zoom at which the group splits.
 * At or above that zoom: parked / boarding / arrived vehicles that sit on a motor park are laid out in an arc or grid
 * beside the park icon; everything else is pushed apart in screen space (a ring or spiral around the group's centroid,
 * so it stays correct as the map rotates). Offsets apply to the displayed position only. A short leader is drawn when a
 * moving vehicle is shifted; park grids have no leaders, so a busy park does not grow a starburst.
 */

export const CLUSTER_BELOW_ZOOM = 11;
export const CLUSTER_CELL_PX = 48;

export type Xy = { x: number; y: number };
export type Projector = {
  zoom: number;
  project: (lngLat: [number, number]) => Xy;
  unproject: (pt: Xy) => { lng: number; lat: number };
};

export type LayoutInput = {
  id: string;
  lon: number;
  lat: number;
  status?: string | null;
  state?: string | null;
  /** Boarding, arrived, or otherwise standing at a motor park — laid out beside the park when zoomed in. */
  atPark?: boolean;
  parkId?: string | null;
  kind?: "vehicle" | "ambulance";
};

export type Park = { id: string; lon: number; lat: number };

export type PlacedVehicle = {
  id: string;
  lon: number;
  lat: number;
  trueLon: number;
  trueLat: number;
  offset: boolean;
  kind: "vehicle" | "ambulance";
};

export type ClusterWorst = "alert" | "warn" | "stale" | "ok";

export type PlacedCluster = {
  id: string;
  lon: number;
  lat: number;
  count: number;
  worst: ClusterWorst;
  memberIds: string[];
  expansionZoom: number;
  west: number;
  south: number;
  east: number;
  north: number;
};

export type LayoutResult = {
  vehicles: PlacedVehicle[];
  clusters: PlacedCluster[];
  leaders: { from: [number, number]; to: [number, number] }[];
};

export const CLUSTER_COLOR: Record<ClusterWorst, string> = {
  alert: "#FF5A5F",
  warn: "#F59E3B",
  stale: "#8B95A7",
  ok: "#3DDC97",
};

/** Icon centre-to-centre gap in CSS pixels, matching the live icon-size ramp (24 px base + padding). */
export function iconGapPx(zoom: number): number {
  const t = zoom <= 4 ? 0.62 : zoom >= 12 ? 1.25 : zoom <= 7 ? 0.62 + ((zoom - 4) * (0.85 - 0.62)) / 3 : 0.85 + ((zoom - 7) * (1.25 - 0.85)) / 5;
  return Math.round(24 * t + 8);
}

function sev(state?: string | null, status?: string | null): number {
  const s = `${state ?? ""} ${status ?? ""}`.toLowerCase();
  if (/\balert\b/.test(s)) return 3;
  if (/\bwarn\b|\bdelayed\b/.test(s)) return 2;
  if (/\bstale\b|\boffline\b/.test(s)) return 1;
  return 0;
}

export function worstOf(items: { state?: string | null; status?: string | null }[]): ClusterWorst {
  const n = items.reduce((m, i) => Math.max(m, sev(i.state, i.status)), 0);
  return n >= 3 ? "alert" : n === 2 ? "warn" : n === 1 ? "stale" : "ok";
}

export function projectorFromMap(m: { getZoom: () => number; project: (ll: [number, number]) => Xy; unproject: (pt: [number, number]) => { lng: number; lat: number } }): Projector {
  return { zoom: m.getZoom(), project: (ll) => m.project(ll), unproject: (pt) => m.unproject([pt.x, pt.y]) };
}

const dist2 = (a: Xy, b: Xy) => {
  const dx = a.x - b.x, dy = a.y - b.y;
  return dx * dx + dy * dy;
};

/** Union-find groups of projected points that sit within `radius` pixels of each other (including identical coordinates). */
export function groupsWithin(pts: Xy[], radius: number): number[][] {
  const n = pts.length;
  if (!n) return [];
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const cell = Math.max(1, radius);
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${x},${y}`;
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(pts[i]!.x / cell), cy = Math.floor(pts[i]!.y / cell);
    const bucket = grid.get(key(cx, cy));
    if (bucket) bucket.push(i); else grid.set(key(cx, cy), [i]);
  }
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!, cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const bucket = grid.get(key(cx + dx, cy + dy));
      if (!bucket) continue;
      for (const j of bucket) {
        if (j <= i) continue;
        if (dist2(p, pts[j]!) <= r2) {
          const a = find(i), b = find(j);
          if (a !== b) parent[b] = a;
        }
      }
    }
  }
  const out = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const g = out.get(r);
    if (g) g.push(i); else out.set(r, [i]);
  }
  return [...out.values()];
}

function slot(i: number, n: number, gap: number, angle0: number, minR = 0): Xy {
  if (n <= 8) {
    const r = n === 1 ? (minR || 0) : Math.max(minR, gap / (2 * Math.sin(Math.PI / n)));
    const a = angle0 + (i * 2 * Math.PI) / n;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  }
  const golden = Math.PI * (3 - Math.sqrt(5));
  const r = gap * Math.sqrt(i + 0.5);
  const a = angle0 + i * golden;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

const angleOf = (ids: string[]) => {
  let h = 7;
  for (const id of ids) for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 360) * (Math.PI / 180);
};

function expansionZoom(members: Xy[], current: number, cell: number): number {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of members) { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; }
  const span = Math.max(maxX - minX, maxY - minY);
  if (span < 1) return Math.min(18, Math.max(CLUSTER_BELOW_ZOOM, current + 1.5));
  const dz = Math.log2(cell / span);
  return Math.min(18, Math.max(current + 0.6, current + dz + 0.35));
}

function bboxOf(items: LayoutInput[]) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const i of items) {
    if (i.lon < west) west = i.lon; if (i.lon > east) east = i.lon;
    if (i.lat < south) south = i.lat; if (i.lat > north) north = i.lat;
  }
  return { west, south, east, north };
}

/** Place vehicles standing at a park in an arc (few) or a grid (many), to the lower-right of the park icon. */
function parkSlots(n: number, park: Xy, gap: number): Xy[] {
  if (n <= 7) {
    const r = gap * (n <= 3 ? 1.05 : 1.2);
    return Array.from({ length: n }, (_, i) => {
      const a = (Math.PI * 0.15) + ((i + 0.5) / n) * (Math.PI * 0.7);
      return { x: park.x + Math.cos(a) * r, y: park.y + Math.sin(a) * r };
    });
  }
  const cols = Math.ceil(Math.sqrt(n));
  const origin = { x: park.x + gap * 0.9, y: park.y + gap * 0.35 };
  return Array.from({ length: n }, (_, i) => ({ x: origin.x + (i % cols) * gap, y: origin.y + Math.floor(i / cols) * gap }));
}

const PARK_PX = 40;

export function layoutVehicles(proj: Projector, items: LayoutInput[], parks: Park[] = [], opts?: { followId?: string | null }): LayoutResult {
  const vehicles: PlacedVehicle[] = [];
  const clusters: PlacedCluster[] = [];
  const leaders: LayoutResult["leaders"] = [];
  if (!items.length) return { vehicles, clusters, leaders };

  const projected = items.map((it) => ({ it, true: proj.project([it.lon, it.lat]) }));

  if (proj.zoom < CLUSTER_BELOW_ZOOM) {
    const groups = groupsWithin(projected.map((p) => p.true), CLUSTER_CELL_PX);
    for (const g of groups) {
      const members = g.map((i) => projected[i]!);
      if (g.length === 1) {
        const { it } = members[0]!;
        vehicles.push({ id: it.id, lon: it.lon, lat: it.lat, trueLon: it.lon, trueLat: it.lat, offset: false, kind: it.kind ?? "vehicle" });
        continue;
      }
      let sx = 0, sy = 0, slon = 0, slat = 0;
      for (const m of members) { sx += m.true.x; sy += m.true.y; slon += m.it.lon; slat += m.it.lat; }
      const c = proj.unproject({ x: sx / members.length, y: sy / members.length });
      const box = bboxOf(members.map((m) => m.it));
      const ids = members.map((m) => m.it.id).sort();
      clusters.push({
        id: `c:${ids[0]}:${ids.length}`,
        lon: c.lng, lat: c.lat, count: members.length, worst: worstOf(members.map((m) => m.it)),
        memberIds: ids, expansionZoom: expansionZoom(members.map((m) => m.true), proj.zoom, CLUSTER_CELL_PX),
        ...box,
      });
    }
    return { vehicles, clusters, leaders };
  }

  const gap = iconGapPx(proj.zoom);
  const parkPx = parks.map((p) => ({ p, xy: proj.project([p.lon, p.lat]) }));
  const used = new Set<number>();
  const parkGroups = new Map<string, number[]>();

  const assignPark = (idx: number, parkId: string) => {
    const g = parkGroups.get(parkId);
    if (g) g.push(idx); else parkGroups.set(parkId, [idx]);
    used.add(idx);
  };

  for (let i = 0; i < projected.length; i++) {
    const row = projected[i]!, it = row.it;
    if (it.parkId && parkPx.some((x) => x.p.id === it.parkId) && it.atPark) { assignPark(i, it.parkId); continue; }
    if (!it.atPark) continue;
    let best: { id: string; d: number } | null = null;
    for (const { p, xy } of parkPx) {
      const d = Math.sqrt(dist2(row.true, xy));
      if (d <= PARK_PX && (!best || d < best.d)) best = { id: p.id, d };
    }
    if (best) assignPark(i, best.id);
  }

  const placed: { i: number; xy: Xy; pin: boolean; leader: boolean }[] = [];

  for (const [pid, idxs] of parkGroups) {
    const park = parkPx.find((x) => x.p.id === pid)!;
    const order = idxs.slice().sort((a, b) => projected[a]!.it.id.localeCompare(projected[b]!.it.id));
    const slots = parkSlots(order.length, park.xy, gap);
    order.forEach((i, k) => placed.push({ i, xy: slots[k]!, pin: true, leader: false }));
  }

  const rest = projected.map((_, i) => i).filter((i) => !used.has(i));
  const restPts = rest.map((i) => projected[i]!.true);
  const groups = groupsWithin(restPts, gap);
  for (const g of groups) {
    const idxs = g.map((k) => rest[k]!);
    if (idxs.length === 1) {
      placed.push({ i: idxs[0]!, xy: projected[idxs[0]!]!.true, pin: false, leader: false });
      continue;
    }
    const rows = idxs.map((i) => projected[i]!);
    const follow = opts?.followId && rows.some((r) => r.it.id === opts.followId) ? rows.find((r) => r.it.id === opts.followId)! : null;
    const cx = follow ? follow.true.x : rows.reduce((s, r) => s + r.true.x, 0) / rows.length;
    const cy = follow ? follow.true.y : rows.reduce((s, r) => s + r.true.y, 0) / rows.length;
    const order = idxs.slice().sort((a, b) => projected[a]!.it.id.localeCompare(projected[b]!.it.id));
    const a0 = angleOf(order.map((i) => projected[i]!.it.id));
    if (follow) {
      placed.push({ i: projected.indexOf(follow), xy: follow.true, pin: true, leader: false });
      const others = order.filter((i) => projected[i]!.it.id !== follow.it.id);
      others.forEach((i, k) => {
        const s = slot(k, others.length, gap, a0, gap);
        placed.push({ i, xy: { x: cx + s.x, y: cy + s.y }, pin: false, leader: true });
      });
    } else {
      order.forEach((i, k) => {
        const s = slot(k, order.length, gap, a0);
        placed.push({ i, xy: { x: cx + s.x, y: cy + s.y }, pin: false, leader: true });
      });
    }
  }

  for (const p of placed) {
    const it = projected[p.i]!.it;
    const ll = p.pin && !p.leader && p.xy === projected[p.i]!.true ? { lng: it.lon, lat: it.lat } : proj.unproject(p.xy);
    const dx = p.xy.x - projected[p.i]!.true.x, dy = p.xy.y - projected[p.i]!.true.y;
    const moved = dx * dx + dy * dy >= 36;
    vehicles.push({ id: it.id, lon: ll.lng, lat: ll.lat, trueLon: it.lon, trueLat: it.lat, offset: moved, kind: it.kind ?? "vehicle" });
    if (p.leader && moved) leaders.push({ from: [it.lon, it.lat], to: [ll.lng, ll.lat] });
  }
  return { vehicles, clusters, leaders };
}

export function clusterFeatures(clusters: PlacedCluster[]): GeoJSON.Feature[] {
  return clusters.map((c) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [c.lon, c.lat] },
    properties: { id: c.id, count: c.count, worst: c.worst, color: CLUSTER_COLOR[c.worst], expansionZoom: c.expansionZoom, west: c.west, south: c.south, east: c.east, north: c.north, members: c.memberIds.join(",") },
  }));
}

export function leaderFeatures(leaders: LayoutResult["leaders"]): GeoJSON.Feature[] {
  return leaders.map((l, i) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [l.from, l.to] }, properties: { id: `ld-${i}` } }));
}

export const clusterCirclePaint = {
  "circle-radius": ["step", ["get", "count"], 14, 10, 16, 25, 18, 50, 20] as unknown as number,
  "circle-color": ["get", "color"] as unknown as string,
  "circle-stroke-color": "#ffffff",
  "circle-stroke-width": 2,
  "circle-opacity": 0.95,
};

export const clusterLabelLayout = {
  "text-field": ["to-string", ["get", "count"]],
  "text-size": 12,
  "text-font": ["Noto Sans Regular"],
  "text-allow-overlap": true,
  "text-ignore-placement": true,
} as const;

export const leaderLinePaint = {
  "line-color": "#E8EEF6",
  "line-width": 1,
  "line-opacity": 0.7,
  "line-dasharray": [2, 2],
};

/** Ease the map to a cluster: fit its members when they have a span, otherwise zoom to the expansion zoom. */
export function clusterFromProps(p: Record<string, unknown>): { lon: number; lat: number; expansionZoom: number; west: number; south: number; east: number; north: number } | null {
  const num = (k: string) => { const n = Number(p[k]); return Number.isFinite(n) ? n : null; };
  const west = num("west"), south = num("south"), east = num("east"), north = num("north"), expansionZoom = num("expansionZoom");
  // lon/lat come from the feature geometry at the call site; the properties carry the bbox and zoom.
  if (expansionZoom == null || west == null || south == null || east == null || north == null) return null;
  return { lon: 0, lat: 0, expansionZoom, west, south, east, north };
}

export function clusterCamera(c: { lon: number; lat: number; expansionZoom: number; west: number; south: number; east: number; north: number }, currentZoom: number): { center: [number, number]; zoom: number } | { bounds: [[number, number], [number, number]] } {
  const span = Math.max(c.east - c.west, c.north - c.south);
  if (span > 0.002) return { bounds: [[c.west, c.south], [c.east, c.north]] };
  return { center: [c.lon, c.lat], zoom: Math.max(currentZoom + 0.6, c.expansionZoom) };
}
