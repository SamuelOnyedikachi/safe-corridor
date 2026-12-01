// Builds src/lib/demo/routes.json: real road geometry for the demo corridors, fetched once from the public OSRM server.
// Usage: node scripts/build-demo-routes.mjs   (only needed when the corridor list changes; the JSON is committed)
import fs from "node:fs";
const src = fs.readFileSync("src/lib/towns.ts", "utf8");
const T = Object.fromEntries([...src.matchAll(/name: "([^"]+)", state: "[^"]+", at: \[([\d.]+), ([\d.]+)\]/g)].map((m) => [m[1], [Number(m[2]), Number(m[3])]]));
const CORRIDORS = [
  ["Lagos", "Sagamu", "Ibadan"],
  ["Lagos", "Ibadan", "Ogbomoso", "Ilorin", "Abuja"],
  ["Lagos", "Ijebu-Ode", "Ore", "Benin City", "Asaba", "Onitsha", "Awka", "Enugu"],
  ["Abuja", "Kaduna", "Zaria", "Kano"],
  ["Port Harcourt", "Aba", "Umuahia", "Enugu"],
  ["Abuja", "Lokoja", "Okene", "Auchi", "Benin City"],
  ["Enugu", "Makurdi", "Lafia", "Keffi", "Abuja"],
  ["Abuja", "Keffi", "Jos"],
  ["Ibadan", "Osogbo", "Ilorin"],
  ["Port Harcourt", "Owerri", "Onitsha"],
  ["Calabar", "Uyo", "Port Harcourt"],
  ["Lagos", "Abeokuta"],
  ["Benin City", "Warri"],
  ["Kano", "Katsina"],
  ["Abuja", "Suleja", "Minna"],
  ["Akure", "Ore"],
  ["Enugu", "Abakaliki"],
];
function simplify(path, tol) {
  if (path.length <= 2) return path;
  const keep = new Uint8Array(path.length); keep[0] = keep[path.length - 1] = 1;
  const stack = [[0, path.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop(); const [ax, ay] = path[s], [bx, by] = path[e];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) { const [px, py] = path[i]; const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0; const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); if (d > maxD) { maxD = d; idx = i; } }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return path.filter((_, i) => keep[i]).map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]);
}
const out = [];
for (const stops of CORRIDORS) {
  const coords = stops.map((s) => { if (!T[s]) throw new Error("unknown town " + s); return T[s].join(","); }).join(";");
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`).then((x) => x.json());
  if (r.code !== "Ok") throw new Error(stops.join("-") + " " + r.code);
  const path = simplify(r.routes[0].geometry.coordinates, 0.0015);
  out.push({ stops, km: Math.round(r.routes[0].distance / 1000), minutes: Math.round((r.routes[0].duration / 60) * 1.25), path });
  console.log(stops.join(" – "), out.at(-1).km, "km", path.length, "pts");
  await new Promise((r) => setTimeout(r, 1200));
}
fs.writeFileSync("src/lib/demo/routes.json", JSON.stringify(out));
