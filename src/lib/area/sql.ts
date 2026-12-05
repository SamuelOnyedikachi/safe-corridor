/**
 * The geometry filter as SQL. Fixed fragments with bound parameters only: a bounding box first (cheap, index-friendly),
 * then the exact test with Postgres' built-in geometric types (point <@ polygon), so it works with or without PostGIS.
 * Circles use the haversine distance in metres; buffered lines use the union of polygons from areaPolygons().
 */
import { sql, type SQL } from "drizzle-orm";
import { areaPolygons, type Area } from "./geometry";

const polyText = (ring: [number, number][]) => `(${ring.map(([x, y]) => `(${x},${y})`).join(",")})`;

export function areaCond(a: Area, lon: SQL, lat: SQL): SQL {
  const [x0, y0, x1, y1] = a.bbox;
  const box = sql`(${lon} between ${x0} and ${x1} and ${lat} between ${y0} and ${y1})`;
  const i = a.input;
  // A union of shapes: each part keeps its own exact test (circles stay circles).
  if (i.kind === "multi") return sql`(${box} and (${sql.join((a.parts ?? []).map((x) => areaCond(x, lon, lat)), sql` or `)}))`;
  if (i.kind === "circle") {
    const [cx, cy] = i.center;
    const d = sql`(2 * 6371008.8 * asin(least(1, sqrt(power(sin(radians(${lat} - ${cy}) / 2), 2) + cos(radians(${cy})) * cos(radians(${lat})) * power(sin(radians(${lon} - ${cx}) / 2), 2)))))`;
    return sql`(${box} and ${d} <= ${i.radiusM})`;
  }
  const polys = areaPolygons(a).map((r) => sql`point(${lon}, ${lat}) <@ ${polyText(r)}::polygon`);
  return sql`(${box} and (${sql.join(polys, sql` or `)}))`;
}
