#!/usr/bin/env python3
"""
Builds data/landmarks/osm-corridors.json: REAL places from OpenStreetMap along the Safe Corridor highways.
Source: a Nigeria OSM extract (.osm.pbf, e.g. https://download.openstreetmap.fr/extracts/africa/nigeria-latest.osm.pbf
or Geofabrik). Data (c) OpenStreetMap contributors, ODbL 1.0. The output is committed so production never needs Overpass.

Usage: pip install osmium && python3 scripts/build-landmarks.py path/to/nigeria-latest.osm.pbf [--fresh]
(candidates are cached beside the extract; --fresh re-reads it)
Corridors: src/lib/demo/routes.json (real road geometry for the main interstate highways).
Nothing here is invented: every row is an OSM element with its own id, position and tags.
"""
import json, math, re, sys, collections
import osmium

PBF = sys.argv[1] if len(sys.argv) > 1 else "../osm-data/nigeria-latest.osm.pbf"
ROUTES = json.load(open("src/lib/demo/routes.json"))
AREAS = json.load(open("src/lib/areas/nigeria-areas.json"))["areas"]

# Max distance from the highway, per kind (metres). Big public-help places get a wide band; very common ones a narrow one.
BUFFER = {"hospital": 5000, "health": 5000, "police": 5000, "frsc": 10000, "government": 3000, "transport": 3000,
          "fuel": 1000, "pharmacy": 1500, "school": 1000, "church": 1000, "mosque": 1000}

def kind_of(t):
    a, hc, name = t.get("amenity", ""), t.get("healthcare", ""), (t.get("name") or t.get("name:en") or "")
    low = name.lower()
    if re.search(r"\bfrsc\b|road safety", low) and (a in ("police", "") or t.get("office") == "government" or t.get("government")): return "frsc"
    if a == "police": return "police"
    if a == "hospital" or hc == "hospital": return "hospital"
    if a in ("clinic", "doctors") or hc in ("clinic", "centre", "doctor", "health_post", "birthing_centre", "laboratory") or t.get("health_facility:type"): return "health"
    if a == "pharmacy" or hc == "pharmacy": return "pharmacy"
    if a == "fuel": return "fuel"
    if a in ("bus_station",) or (t.get("public_transport") == "station" and (t.get("bus") == "yes" or "park" in low)) or \
       (a == "taxi" and "park" in low) or re.search(r"\bmotor ?park\b|\bbus terminal\b", low) or \
       ((t.get("office") in ("company", "transport", "logistics") or t.get("shop") == "travel_agency") and re.search(r"transport|motors|travels|\bline\b|express|mass transit", low)):
        return "transport"
    # Government houses, state/federal secretariats and LGA secretariats/councils. Names alone only count when nothing else
    # (a church, hall, party office, junction) explains them.
    noise = re.search(r"\b(pdp|apc|apga|lp|nba|nysc|nuj|catholic|baptist|anglican|ecwa|church|chapel|mosque|banquet|hall|junction|opposite|proposed|park|garage|hotel|school)\b", low)
    if a == "townhall" or t.get("office") == "government" or t.get("government") or t.get("building") == "government" or \
       (not noise and not a and re.search(r"government house|(state|federal|government) secretariat|secretariat complex|local government (secretariat|council|headquarters|hq|authority|area council)|\blga (hq|headquarters|secretariat|office)|area council", low)):
        party = re.search(r"\b(pdp|apc|apga|lp|nnpp|adc|sdp)\b|banquet|event cent|opposite", low)
        if name and not party and not (noise and a != "townhall" and t.get("office") != "government"): return "government"
    if a in ("school", "college", "university"): return "school"
    if a == "place_of_worship":
        r = t.get("religion", "")
        if r == "christian": return "church"
        if r == "muslim": return "mosque"
        if re.search(r"church|chapel|cathedral|parish|assembly|ministr", low): return "church"
        if re.search(r"mosque|masjid|juma", low): return "mosque"
    return None

KEEP = {"amenity", "healthcare", "healthcare:speciality", "operator", "operator:type", "phone", "contact:phone", "contact:mobile", "emergency",
        "addr:street", "addr:city", "addr:state", "religion", "denomination", "office", "government", "admin_level", "brand", "opening_hours",
        "isced:level", "school", "health_facility:type", "website", "name:en", "official_name", "alt_name", "bus", "public_transport"}

class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__(); self.out = []
    def grab(self, typ, oid, tags, lat, lon):
        t = {k: v for k, v in tags}
        k = kind_of(t)
        if not k: return
        self.out.append((typ, oid, k, t, lat, lon))
    def node(self, n):
        if len(n.tags) and n.location.valid(): self.grab("node", n.id, n.tags, n.location.lat, n.location.lon)
    def way(self, w):
        if not len(w.tags): return
        if not any(k in w.tags for k in ("amenity", "healthcare", "office", "government", "building", "public_transport", "shop")): return
        pts = [(nd.lat, nd.lon) for nd in w.nodes if nd.location.valid()]
        if pts: self.grab("way", w.id, w.tags, sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))

import os
CACHE = os.path.join(os.path.dirname(os.path.abspath(PBF)), "landmark-candidates.json")
if os.path.exists(CACHE) and "--fresh" not in sys.argv:
    # Re-run on the cached candidates (tags kept in full), so kind rules can be tuned without re-reading the extract.
    class C: pass
    h = C(); h.out = [(a, b, kind_of(t), t, la, lo) for a, b, _, t, la, lo in json.load(open(CACHE))]
    h.out = [x for x in h.out if x[2]]
else:
    h = H()
    h.apply_file(PBF, locations=True, idx="flex_mem")
    json.dump(h.out, open(CACHE, "w"))
print("candidates", len(h.out), collections.Counter(x[2] for x in h.out), file=sys.stderr)

# ---- distance to the corridors (grid of segments, metres via a local equirectangular projection) ----
CELL = 0.1
grid = collections.defaultdict(list)
segs = []
for ri, r in enumerate(ROUTES):
    p = r["path"]
    for i in range(len(p) - 1):
        a, b = p[i], p[i + 1]
        si = len(segs); segs.append((a, b, ri))
        for gx in range(int(math.floor(min(a[0], b[0]) / CELL)) - 1, int(math.floor(max(a[0], b[0]) / CELL)) + 2):
            for gy in range(int(math.floor(min(a[1], b[1]) / CELL)) - 1, int(math.floor(max(a[1], b[1]) / CELL)) + 2):
                grid[(gx, gy)].append(si)

def nearest(lon, lat):
    best, bri = 1e18, -1
    kx = 111320 * math.cos(math.radians(lat)); ky = 110574
    for si in grid.get((int(math.floor(lon / CELL)), int(math.floor(lat / CELL))), ()):
        (ax, ay), (bx, by), ri = segs[si]
        ax, ay, bx, by, px, py = ax * kx, ay * ky, bx * kx, by * ky, lon * kx, lat * ky
        dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L)) if L else 0
        d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
        if d < best: best, bri = d, ri
    return best, bri

# ---- state / LGA by point in polygon (the bundled OCHA boundaries) ----
def inside(r, x, y):
    ins = False; j = len(r) - 1
    for i in range(len(r)):
        xi, yi = r[i]; xj, yj = r[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi: ins = not ins
        j = i
    return ins
def area_at(lon, lat):
    st = lga = None
    for a in AREAS:
        b = a["bbox"]
        if a["level"] == "senatorial" or lon < b[0] or lon > b[2] or lat < b[1] or lat > b[3]: continue
        if inside(a["ring"], lon, lat):
            if a["level"] == "state": st = a["name"]
            else: lga = a["name"]; st = st or a["state"]
    return st, lga

GENERIC = {"hospital": "Hospital", "health": "Health centre", "police": "Police station", "frsc": "FRSC office", "fuel": "Fuel station", "pharmacy": "Pharmacy"}
rows, seen = [], set()
for typ, oid, k, t, lat, lon in h.out:
    d, ri = nearest(lon, lat)
    if d > BUFFER[k]: continue
    name = (t.get("name") or t.get("name:en") or t.get("official_name") or "").strip()
    if not name and k == "fuel" and t.get("brand"): name = t["brand"].strip()
    if not name:
        if k not in GENERIC: continue  # an unnamed school or church is not useful to a responder
        name = ""  # kept, shown as "<kind> (no name on the map)"
    key = f"{typ}/{oid}"
    if key in seen: continue
    seen.add(key)
    st, lga = area_at(lon, lat)
    stops = ROUTES[ri]["stops"]
    rows.append({"osm": key, "kind": k, "name": name[:120], "lat": round(lat, 6), "lon": round(lon, 6), "state": st, "lga": lga,
                 "hwyM": int(round(d)), "hwy": f"{stops[0]} – {stops[-1]}", "tags": {x: v[:200] for x, v in t.items() if x in KEEP}})
rows.sort(key=lambda r: (r["kind"], r["osm"]))
out = {"source": "OpenStreetMap contributors, https://www.openstreetmap.org/copyright (ODbL 1.0)",
       "extract": PBF.split("/")[-1], "corridors": [" – ".join(r["stops"]) for r in ROUTES], "buffersM": BUFFER,
       "count": len(rows), "byKind": dict(collections.Counter(r["kind"] for r in rows)), "rows": rows}
json.dump(out, open("data/landmarks/osm-corridors.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(json.dumps(out["byKind"]), len(rows), file=sys.stderr)
