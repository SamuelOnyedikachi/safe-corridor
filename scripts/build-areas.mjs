// Builds src/lib/areas/nigeria-areas.json from the OCHA COD-AB Nigeria boundaries (HDX, CC BY-IGO).
// Usage: node scripts/build-areas.mjs [folder with states.geojson, senatorial-districts.geojson, lgas.geojson, settlements.geojson]
// Default folder: ../company-map/cistech-map-main/data/boundaries (the same public dataset, already downloaded there).
// The output is static data shipped in this repo; nothing calls the company map at run time.
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2] ?? path.resolve("../company-map/cistech-map-main/data/boundaries");
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));

function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s], [bx, by] = pts[e];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = pts[i];
      const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const ringArea = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s / 2); };
/** Largest outer ring of a Polygon or MultiPolygon (islands and holes are dropped; fine for "is this point in the area" checks). */
function mainRing(g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  let best = null;
  for (const p of polys) if (p[0] && (!best || ringArea(p[0]) > ringArea(best))) best = p[0];
  return best ?? [];
}
const r5 = (n) => Math.round(n * 10000) / 10000;

function layer(fc, level, tol) {
  return fc.features.map((f) => {
    let ring = simplify(mainRing(f.geometry).map(([x, y]) => [r5(x), r5(y)]), tol);
    if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring = ring.slice(0, -1);
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return { id: f.properties.pcode ?? `${level}:${f.properties.name}`, name: f.properties.name, level, state: level === "state" ? f.properties.name : f.properties.state ?? null, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], ring };
  }).filter((a) => a.ring.length >= 3);
}

const states = layer(read("states.geojson"), "state", 0.004);
const lgas = layer(read("lgas.geojson"), "lga", 0.0025);
// The 109 senatorial districts (3 per state, 1 for the FCT), same OCHA COD-AB release the CisTech map uses for "Mark Area".
const senatorial = layer(read("senatorial-districts.geojson"), "senatorial", 0.003).map((a) => ({ ...a, id: `SD:${a.id}` }));
const towns = read("settlements.geojson").features.map((f) => ({ name: f.properties.name, lga: f.properties.lga ?? null, state: f.properties.state ?? null, at: f.geometry.coordinates.map(r5) }));
const out = {
  source: "OCHA Field Information Services Section (FISS), Nigeria - Subnational Administrative Boundaries (COD-AB), Humanitarian Data Exchange, https://data.humdata.org/dataset/cod-ab-nga. Licence: CC BY-IGO 3.0. Simplified for Safe Corridor (largest ring per area, ~250-450 m tolerance).",
  areas: [...states, ...senatorial, ...lgas], towns,
};
fs.writeFileSync("src/lib/areas/nigeria-areas.json", JSON.stringify(out));
console.log(`states ${states.length}, senatorial ${senatorial.length}, lgas ${lgas.length}, towns ${towns.length}, ${(fs.statSync("src/lib/areas/nigeria-areas.json").size / 1024).toFixed(0)} KB`);
