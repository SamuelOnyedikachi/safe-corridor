import { describe, expect, it } from "vitest";
import { CLUSTER_BELOW_ZOOM, iconGapPx, layoutVehicles, worstOf, groupsWithin, type Projector, type LayoutInput } from "@/lib/map/vehicleLayout";

/** Equirectangular projector around a centre, with optional bearing (clockwise degrees). */
function makeProj(zoom: number, bearing = 0, origin: [number, number] = [5.6, 6.3]): Projector {
  const scale = (256 * 2 ** zoom) / 360;
  const rad = (bearing * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  return {
    zoom,
    project: ([lng, lat]) => {
      const x = (lng - origin[0]) * scale, y = (origin[1] - lat) * scale;
      return { x: x * cos - y * sin, y: x * sin + y * cos };
    },
    unproject: ({ x, y }) => {
      const rx = x * cos + y * sin, ry = -x * sin + y * cos;
      return { lng: origin[0] + rx / scale, lat: origin[1] - ry / scale };
    },
  };
}

const v = (id: string, lon: number, lat: number, extra: Partial<LayoutInput> = {}): LayoutInput => ({ id, lon, lat, ...extra });

describe("vehicle layout", () => {
  it("keeps isolated vehicles on their true point", () => {
    const r = layoutVehicles(makeProj(12), [v("a", 5.6, 6.3), v("b", 5.8, 6.5)]);
    expect(r.clusters).toHaveLength(0);
    expect(r.vehicles).toHaveLength(2);
    for (const p of r.vehicles) {
      expect(p.offset).toBe(false);
      expect(p.lon).toBeCloseTo(p.trueLon, 8);
      expect(p.lat).toBeCloseTo(p.trueLat, 8);
    }
  });

  it("separates vehicles that share a coordinate when zoomed in", () => {
    const r = layoutVehicles(makeProj(13), [v("sc-1", 5.614, 6.339), v("sc-2", 5.614, 6.339), v("sc-3", 5.614, 6.339)]);
    expect(r.vehicles).toHaveLength(3);
    const keys = new Set(r.vehicles.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
    expect(keys.size).toBe(3);
    expect(r.vehicles.every((p) => p.offset)).toBe(true);
    expect(r.leaders.length).toBe(3);
  });

  it("is stable (same ids keep the same slot) and bearing-aware", () => {
    const pts = [v("b", 5.614, 6.339), v("a", 5.614, 6.339), v("c", 5.614, 6.339)];
    const a = layoutVehicles(makeProj(13, 0), pts);
    const b = layoutVehicles(makeProj(13, 0), [pts[2]!, pts[0]!, pts[1]!]);
    const pos = (r: typeof a, id: string) => r.vehicles.find((x) => x.id === id)!;
    expect(pos(a, "a").lon).toBeCloseTo(pos(b, "a").lon, 8);
    expect(pos(a, "a").lat).toBeCloseTo(pos(b, "a").lat, 8);
    const rot = layoutVehicles(makeProj(13, 40), pts);
    // Screen-space ring: after a 40° camera rotation the geographic offsets change, so they still do not coincide.
    const keys = new Set(rot.vehicles.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
    expect(keys.size).toBe(3);
  });

  it("clusters nearby vehicles below z11 and colours the badge by the worst status", () => {
    const r = layoutVehicles(makeProj(8), [
      v("a", 5.614, 6.339, { state: "ok" }),
      v("b", 5.6141, 6.339, { state: "alert" }),
      v("c", 5.614, 6.3391, { state: "ok" }),
    ]);
    expect(r.vehicles).toHaveLength(0);
    expect(r.clusters).toHaveLength(1);
    expect(r.clusters[0]!.count).toBe(3);
    expect(r.clusters[0]!.worst).toBe("alert");
    expect(r.clusters[0]!.expansionZoom).toBeGreaterThanOrEqual(CLUSTER_BELOW_ZOOM);
  });

  it("leaves a lone vehicle unclustered when zoomed out", () => {
    const r = layoutVehicles(makeProj(6), [v("a", 5.6, 6.3)]);
    expect(r.clusters).toHaveLength(0);
    expect(r.vehicles).toHaveLength(1);
  });

  it("lays parked vehicles out beside the park, not on top of it or each other", () => {
    const park = { id: "benin-park", lon: 5.614, lat: 6.339 };
    const r = layoutVehicles(makeProj(14), [
      v("p1", 5.614, 6.339, { atPark: true, status: "boarding" }),
      v("p2", 5.614, 6.339, { atPark: true, status: "boarding" }),
      v("p3", 5.614, 6.339, { atPark: true, status: "arrived" }),
    ], [park]);
    expect(r.vehicles).toHaveLength(3);
    const keys = new Set(r.vehicles.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
    expect(keys.size).toBe(3);
    // None stay exactly on the park icon, and park grids do not grow leader lines.
    for (const p of r.vehicles) {
      expect(p.lon === park.lon && p.lat === park.lat).toBe(false);
    }
    expect(r.leaders).toHaveLength(0);
  });

  it("keeps a followed vehicle on its true point and moves the others", () => {
    const r = layoutVehicles(makeProj(13), [v("keep", 5.614, 6.339), v("other", 5.614, 6.339)], [], { followId: "keep" });
    const keep = r.vehicles.find((p) => p.id === "keep")!;
    const other = r.vehicles.find((p) => p.id === "other")!;
    expect(keep.lon).toBeCloseTo(5.614, 8);
    expect(keep.lat).toBeCloseTo(6.339, 8);
    expect(other.offset).toBe(true);
    expect(other.lon).not.toBeCloseTo(keep.lon, 6);
  });

  it("worstOf picks alert over delayed over stale", () => {
    expect(worstOf([{ state: "ok" }, { status: "delayed" }, { state: "stale" }])).toBe("warn");
    expect(worstOf([{ state: "alert" }, { status: "delayed" }])).toBe("alert");
    expect(worstOf([{ state: "ok" }])).toBe("ok");
  });

  it("groupsWithin joins identical and nearby points only", () => {
    const g = groupsWithin([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 100 }], 28);
    expect(g).toHaveLength(2);
    expect(g.map((x) => x.length).sort()).toEqual([1, 2]);
  });

  it("iconGapPx grows with zoom", () => {
    expect(iconGapPx(12)).toBeGreaterThan(iconGapPx(6));
  });
});
