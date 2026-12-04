import { describe, expect, it } from "vitest";
import {
  LIVE_HOVER_LAYERS, MAPVIEW_HOVER_LAYERS, NEAREST_HOVER_LAYERS, QUERY_HOVER_LAYERS, TOOLKIT_HOVER_LAYERS,
  formatPing, hoverAmbulance, hoverIncident, hoverLandmark, hoverVehicle, prettyStatus, safeHoverText,
} from "@/lib/map/hover";
import { HL_FILL_OPACITY, HL_STROKE_OPACITY, HL_STROKE_WIDTH, highlightPaint, hostVehicleId, needsQueryMarker } from "@/lib/map/highlight";

describe("map hover", () => {
  it("never copies a phone or NIN into hover text", () => {
    expect(safeHoverText("phone", "08012345678")).toBeNull();
    expect(safeHoverText("nin", "12345678901")).toBeNull();
    expect(safeHoverText("nokPhone", "08012345678")).toBeNull();
    expect(safeHoverText("plate", "ABC-123-XY")).toBe("ABC-123-XY");
  });

  it("builds a vehicle card with plate, operator, route, status, speed and ping age", () => {
    const c = hoverVehicle({
      id: "t1", plate: "ABC-123-XY", code: "SC-01", operator: "Peace Mass", origin: "Abuja", destination: "Lokoja",
      status: "on_route", speedKph: 82, lastFixAt: new Date(Date.now() - 15_000).toISOString(),
    });
    expect(c.kicker).toBe("Vehicle");
    expect(c.title).toBe("ABC-123-XY");
    expect(c.rows.some((r) => r.includes("Peace Mass"))).toBe(true);
    expect(c.rows.some((r) => r.includes("Abuja") && r.includes("Lokoja"))).toBe(true);
    expect(c.rows.some((r) => r.includes("On route") && r.includes("82 km/h"))).toBe(true);
    expect(c.rows.some((r) => /Last ping \d+s ago/.test(r))).toBe(true);
    expect(c.rows.join(" ")).not.toMatch(/080|NIN/i);
  });

  it("masks a private trip the viewer may not see live", () => {
    const pub = hoverVehicle({ id: "p1", plate: "Private car", operator: "Private traveller", origin: "Lokoja", destination: "Abuja", private: true, status: "on_route" });
    expect(pub.kicker).toBe("Private trip");
    expect(pub.title).toBe("Private trip");
    expect(pub.rows).toContain("Private traveller");
    expect(pub.rows.join(" ")).not.toMatch(/ABC-|080|NIN/i);
  });

  it("shows the live plate on a private trip the viewer is allowed to see", () => {
    const live = hoverVehicle({ id: "p1", plate: "ABC-999-ZZ", operator: "Private traveller", private: true, status: "departed", speedKph: 40 });
    expect(live.title).toBe("ABC-999-ZZ");
    expect(live.kicker).toBe("Private trip");
  });

  it("builds a landmark card with kind icon, place and distance", () => {
    const c = hoverLandmark({ id: "l1", name: "A Division Police Station", kind: "police", state: "Kwara", lga: "Ilorin West", distanceM: 420 });
    expect(c.kicker).toBe("Landmark");
    expect(c.title).toBe("A Division Police Station");
    expect(c.rows).toContain("Police");
    expect(c.rows.some((r) => r.includes("Ilorin West") && r.includes("Kwara"))).toBe(true);
    expect(c.rows).toContain("420 m");
    expect(c.icon?.color).toBeTruthy();
    expect(c.icon?.path).toBeTruthy();
  });

  it("builds an ambulance card with name and status", () => {
    const c = hoverAmbulance("a1", "Confluence Rapid Response Ambulance", "available", "Lokoja");
    expect(c.kicker).toBe("Ambulance");
    expect(c.title).toBe("Confluence Rapid Response Ambulance");
    expect(c.rows).toContain("Available");
    expect(c.rows).toContain("Lokoja");
  });

  it("builds an incident card with type, severity and time", () => {
    const c = hoverIncident({ id: "i1", title: "Panic alert", severity: "high", at: "2026-12-04T17:05:00+01:00" });
    expect(c.kicker).toBe("Incident");
    expect(c.title).toBe("Panic alert");
    expect(c.rows.some((r) => /High severity/i.test(r))).toBe(true);
    expect(c.rows.length).toBeGreaterThanOrEqual(2);
  });

  it("formats ping age from seconds or a timestamp", () => {
    expect(formatPing(null, 12)).toBe("Last ping 12s ago");
    expect(formatPing(null, 180)).toBe("Last ping 3 min ago");
    expect(prettyStatus("on_route")).toBe("On route");
    expect(prettyStatus("stale")).toBe("No signal");
  });

  it("covers the interactive layers of each map (not edit handles or the heading chevron)", () => {
    const all = [...LIVE_HOVER_LAYERS, ...MAPVIEW_HOVER_LAYERS, ...TOOLKIT_HOVER_LAYERS, ...QUERY_HOVER_LAYERS, ...NEAREST_HOVER_LAYERS];
    expect(new Set(all).size).toBe(all.length);
    expect(LIVE_HOVER_LAYERS).toContain("sc-veh");
    expect(LIVE_HOVER_LAYERS).toContain("sc-parks");
    expect(LIVE_HOVER_LAYERS).toContain("sc-adv-fill");
    expect(LIVE_HOVER_LAYERS).toContain("sc-routes");
    expect(LIVE_HOVER_LAYERS).toContain("sc-amb");
    expect(LIVE_HOVER_LAYERS).toContain("sc-adv-icon");
    expect(MAPVIEW_HOVER_LAYERS).toContain("sc-lm");
    expect(MAPVIEW_HOVER_LAYERS).toContain("sc-vehicles");
    expect(MAPVIEW_HOVER_LAYERS).toContain("sc-pt-icons");
    expect(MAPVIEW_HOVER_LAYERS).toContain("sc-pt-amb");
    expect(MAPVIEW_HOVER_LAYERS).toContain("sc-corridor-fill");
    expect(TOOLKIT_HOVER_LAYERS).toContain("tk-measure-dist-hit");
    expect(TOOLKIT_HOVER_LAYERS).toContain("tk-text");
    expect(TOOLKIT_HOVER_LAYERS).not.toContain("tk-handle");
    expect(QUERY_HOVER_LAYERS).toContain("tk-qitems-lm");
    expect(QUERY_HOVER_LAYERS).toContain("tk-q-hl");
    expect(QUERY_HOVER_LAYERS).not.toContain("tk-qitems");
    expect(NEAREST_HOVER_LAYERS).toContain("tk-near-lm");
    expect(all.join(" ")).not.toMatch(/tk-handle(?!-)|sc-veh-hover|sc-chev/);
  });
});


describe("query-area highlight", () => {
  it("does not give a second marker to items the live map already draws", () => {
    for (const t of ["trip", "driver", "passenger", "private", "ambulance", "park", "incident", "alert", "advisory"]) {
      expect(needsQueryMarker(t)).toBe(false);
    }
    expect(needsQueryMarker("landmark")).toBe(true);
    expect(needsQueryMarker("departure")).toBe(true);
  });

  it("resolves a vehicle id for trips, private cars and people on a trip", () => {
    expect(hostVehicleId({ type: "trip", id: "t1" })).toBe("t1");
    expect(hostVehicleId({ type: "private", id: "p1" })).toBe("p1");
    expect(hostVehicleId({ type: "passenger", id: "px", tripId: "t1" })).toBe("t1");
    expect(hostVehicleId({ type: "landmark", id: "l1" })).toBeNull();
    expect(hostVehicleId(null)).toBeNull();
  });

  it("uses a thin, low-opacity stroke and almost no fill, with no pulse", () => {
    expect(HL_STROKE_WIDTH).toBe(1);
    expect(HL_STROKE_OPACITY).toBeGreaterThanOrEqual(0.35);
    expect(HL_STROKE_OPACITY).toBeLessThanOrEqual(0.45);
    expect(HL_FILL_OPACITY).toBeLessThanOrEqual(0.08);
    const p = highlightPaint({ color: "#3DDC97", kind: "vehicle" });
    expect(p["circle-stroke-width"]).toBe(1);
    expect(p["circle-stroke-opacity"]).toBe(HL_STROKE_OPACITY);
    expect(p["circle-opacity"]).toBe(HL_FILL_OPACITY);
  });
});
