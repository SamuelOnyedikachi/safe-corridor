import { describe, expect, it } from "vitest";
import { LANDMARK_KINDS } from "@/lib/landmarkKinds";
import { landmarkFeatureProps, landmarkIconExpr, landmarkImageId, landmarkLabelPaint, landmarkSymbolLayout } from "@/lib/map/landmarkSymbols";

const KINDS = Object.keys(LANDMARK_KINDS);

describe("landmark symbols", () => {
  it("names every kind and a selected variant", () => {
    for (const k of KINDS) {
      expect(landmarkImageId(k)).toBe(`sc-lm-${k}`);
      expect(landmarkImageId(k, true)).toBe(`sc-lm-${k}-sel`);
    }
    expect(landmarkImageId("not-a-kind")).toBe("sc-lm-other");
    expect(landmarkImageId("not-a-kind", true)).toBe("sc-lm-other-sel");
  });

  it("covers every kind in the MapLibre icon match", () => {
    const expr = landmarkIconExpr(false);
    expect(expr[0]).toBe("match");
    const ids = KINDS.map((k) => landmarkImageId(k));
    for (const id of ids) expect(expr).toContain(id);
    expect(new Set(ids).size).toBe(KINDS.length);
    const sel = landmarkIconExpr(true);
    for (const k of KINDS) expect(sel).toContain(landmarkImageId(k, true));
  });

  it("stamps the name, kind and selected flag on a feature", () => {
    expect(landmarkFeatureProps("A Division Police Station", "police", true)).toEqual({
      label: "A Division Police Station", lmKind: "police", sel: 1,
    });
    expect(landmarkFeatureProps("Somewhere", "nope", false)).toEqual({
      label: "Somewhere", lmKind: "other", sel: 0,
    });
  });

  it("puts the name under the pin and always labels the selected one", () => {
    const layout = landmarkSymbolLayout();
    expect(layout["icon-anchor"]).toBe("bottom");
    expect(layout["text-anchor"]).toBe("top");
    expect(layout["text-field"]).toEqual(["coalesce", ["get", "label"], ""]);
    expect(layout["text-optional"]).toEqual(["case", ["==", ["get", "sel"], 1], false, true]);
    expect(layout["text-allow-overlap"]).toEqual(["case", ["==", ["get", "sel"], 1], true, false]);
    expect(layout["icon-size"]).toEqual(["case", ["==", ["get", "sel"], 1], 1.15, 1]);
  });

  it("uses a dark halo at night and a light halo by day", () => {
    const night = landmarkLabelPaint(true);
    const day = landmarkLabelPaint(false);
    expect(night["text-color"].toLowerCase()).toBe("#f4f6f8");
    expect(night["text-halo-color"].toLowerCase()).toBe("#07101f");
    expect(day["text-color"].toLowerCase()).toBe("#14213a");
    expect(day["text-halo-color"].toLowerCase()).toBe("#ffffff");
  });
});
