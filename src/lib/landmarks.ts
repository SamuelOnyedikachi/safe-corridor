import type { LandmarkKind } from "./advisories";

export interface LandmarkRow { name: string; kind: LandmarkKind; lat: number; lon: number; state: string | null; phone: string | null; notes: string | null }
const inNg = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 3.5 && lat <= 14.5 && lon >= 2 && lon <= 15.5;

/** Maps common open-data tags (OSM amenity, HDX health-facility types) to our kinds. */
export function kindFrom(v: unknown): LandmarkKind | null {
  const s = String(v ?? "").toLowerCase().trim();
  if (!s) return null;
  if (/frsc|road safety/.test(s)) return "frsc";
  if (/police|division|station.*police/.test(s)) return "police";
  if (/^hospital$|teaching hospital|general hospital|specialist|medical centre|^fmc/.test(s)) return "hospital";
  if (/pharmac|chemist/.test(s)) return "pharmacy";
  if (/clinic|health|medical|phc|doctors|dispensary|maternity/.test(s)) return "health";
  if (/hospital/.test(s)) return "hospital";
  if (/fuel|petrol|filling|gas station/.test(s)) return "fuel";
  if (/bus_station|motor ?park|transport|bus terminal/.test(s)) return "transport";
  if (/government|townhall|secretariat/.test(s)) return "government";
  if (/school|college|university/.test(s)) return "school";
  if (/church|christian|chapel|cathedral/.test(s)) return "church";
  if (/mosque|muslim|masjid/.test(s)) return "mosque";
  if (s === "other") return "other";
  return null;
}

function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/**
 * Parses a landmark import: CSV with a header (name, kind/type/amenity, lat/latitude, lon/lng/longitude, state, phone, notes)
 * or GeoJSON points (properties name, amenity/kind, phone, addr:state). Rows outside Nigeria or with an unknown kind are skipped.
 */
export function parseLandmarks(text: string, fallbackKind: LandmarkKind | null = null, max = 5000): { rows: LandmarkRow[]; skipped: number } {
  const out: LandmarkRow[] = []; let skipped = 0;
  const push = (name: unknown, kind: LandmarkKind | null, lat: number, lon: number, state: unknown, phone: unknown, notes: unknown) => {
    const n = String(name ?? "").trim().slice(0, 120);
    if (!n || !kind || !inNg(lat, lon) || out.length >= max) { skipped++; return; }
    const str = (x: unknown, l: number) => { const s = String(x ?? "").trim(); return s ? s.slice(0, l) : null; };
    out.push({ name: n, kind, lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), state: str(state, 40), phone: str(phone, 30), notes: str(notes, 300) });
  };
  const t = text.trim();
  if (t.startsWith("{")) {
    const j = JSON.parse(t) as { features?: { geometry?: { type?: string; coordinates?: number[] }; properties?: Record<string, unknown> }[] };
    for (const f of j.features ?? []) {
      const p = f.properties ?? {};
      if (f.geometry?.type !== "Point" || !f.geometry.coordinates) { skipped++; continue; }
      const [lon, lat] = f.geometry.coordinates;
      push(p.name ?? p["name:en"], kindFrom(p.kind ?? p.amenity ?? p.type ?? p.category) ?? fallbackKind, Number(lat), Number(lon), p.state ?? p["addr:state"], p.phone ?? p["contact:phone"], p.notes ?? p.description);
    }
    return { rows: out, skipped };
  }
  const rows = csvRows(t);
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = { name: col("name", "facility_name", "title"), kind: col("kind", "type", "amenity", "category"), lat: col("lat", "latitude", "y"), lon: col("lon", "lng", "long", "longitude", "x"), state: col("state", "addr:state", "statename"), phone: col("phone", "telephone", "contact"), notes: col("notes", "description", "address") };
  if (ci.name < 0 || ci.lat < 0 || ci.lon < 0) throw new Error("The CSV needs name, lat and lon columns.");
  for (const r of rows) push(r[ci.name], (ci.kind >= 0 ? kindFrom(r[ci.kind]) : null) ?? fallbackKind, Number(r[ci.lat]), Number(r[ci.lon]), ci.state >= 0 ? r[ci.state] : null, ci.phone >= 0 ? r[ci.phone] : null, ci.notes >= 0 ? r[ci.notes] : null);
  return { rows: out, skipped };
}
