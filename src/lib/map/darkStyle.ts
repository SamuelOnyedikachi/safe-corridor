/** Recolours any OpenMapTiles-schema MapLibre style into the 'Safe Corridor dark' look, without changing the company map. */
type Layer = { id: string; type: string; paint?: Record<string, unknown>; layout?: Record<string, unknown>; "source-layer"?: string };
export const SC = { navy: "#0B1426", water: "#0E1D33", land: "#101B30", slate: "#22314D", road: "#2B3D5E", casing: "#16223A", text: "rgba(244,246,248,0.72)", halo: "#0B1426", building: "#16223A" };

export function toDark(style: Record<string, unknown>): Record<string, unknown> {
  const s = JSON.parse(JSON.stringify(style)) as { layers?: Layer[]; name?: string };
  s.name = "Safe Corridor dark";
  for (const l of s.layers ?? []) {
    const p = (l.paint ??= {});
    const sl = l["source-layer"] ?? "";
    const id = l.id.toLowerCase();
    if (l.type === "background") p["background-color"] = SC.navy;
    else if (l.type === "fill") {
      if (sl === "water" || id.includes("water")) p["fill-color"] = SC.water;
      else if (sl === "building" || id.includes("building")) { p["fill-color"] = SC.building; p["fill-outline-color"] = SC.casing; }
      else { p["fill-color"] = SC.land; p["fill-opacity"] = 0.6; }
      delete p["fill-pattern"];
    } else if (l.type === "line") {
      if (sl === "water" || sl === "waterway" || id.includes("water")) p["line-color"] = SC.water;
      else if (id.includes("casing")) p["line-color"] = SC.casing;
      else if (/motorway|trunk|primary/.test(id)) p["line-color"] = SC.road;
      else if (sl === "boundary" || id.includes("boundary")) { p["line-color"] = "#3A4A68"; }
      else p["line-color"] = SC.slate;
    } else if (l.type === "symbol") {
      p["text-color"] = SC.text; p["text-halo-color"] = SC.halo; p["text-halo-width"] = 1.2;
      if (sl === "poi") (l.layout ??= {})["visibility"] = "none";
    } else if (l.type === "fill-extrusion") { p["fill-extrusion-color"] = SC.building; }
    else if (l.type === "raster") (l.layout ??= {})["visibility"] = "none";
  }
  return s as Record<string, unknown>;
}
