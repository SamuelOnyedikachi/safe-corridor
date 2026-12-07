/**
 * Rebuilds src/lib/frsc/corridors.json: the FRSC Main 11 Critical Corridors snapped to real roads through their towns.
 * Uses OSRM (OSRM_URL or the public demo server) once at build time; the app never calls it for corridors.
 * Run: npx tsx scripts/build-frsc-corridors.ts
 */
import { writeFileSync } from "node:fs";
import { TOWNS } from "../src/lib/towns";
import { FRSC_CORRIDOR_LIST } from "../src/lib/frsc/list";

const OSRM = (process.env.OSRM_URL ?? "https://router.project-osrm.org").replace(/\/$/, "");
type P = [number, number];

function simplify(pts: P[], tol: number): P[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let idx = -1, max = 0;
    const [x1, y1] = pts[a], [x2, y2] = pts[b], dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / L; if (d > max) { max = d; idx = i; } }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}

const out = [];
for (const c of FRSC_CORRIDOR_LIST) {
  const stops = c.towns.map((n) => { const t = TOWNS.find((x) => x.name === n); if (!t) throw new Error(`Missing town ${n}`); return t.at; });
  const url = `${OSRM}/route/v1/driving/${stops.map((s) => s.join(",")).join(";")}?overview=full&geometries=geojson`;
  const r = await fetch(url).then((x) => x.json()) as { code: string; routes: { distance: number; duration: number; geometry: { coordinates: P[] } }[] };
  if (r.code !== "Ok") throw new Error(`${c.key}: ${r.code}`);
  const path = simplify(r.routes[0].geometry.coordinates, 0.0012);
  out.push({ key: c.key, path, lengthKm: Math.round(r.routes[0].distance / 1000), hours: Math.round(r.routes[0].duration / 360) / 10 });
  console.log(`${c.key}: ${path.length} pts, ${Math.round(r.routes[0].distance / 1000)} km`);
  await new Promise((res) => setTimeout(res, 1200));
}
writeFileSync(new URL("../src/lib/frsc/corridors.json", import.meta.url), JSON.stringify(out) + "\n");
