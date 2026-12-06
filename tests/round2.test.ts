import { describe, expect, it } from "vitest";
import { DEFAULT_ATTRIBUTION, effectiveAttribution, sanitizeAttribution } from "@/lib/map/attribution";
import { needsMove } from "@/lib/client/mapView";
import { legendPosition, tripLegendStatus } from "@/components/map/MapLegend";
import { privateZoneDecision, travellerWarningText } from "@/lib/geofence/core";
import { cleanDepartureRange } from "@/lib/schedules";
import { placeLauncher, LAUNCHER_MAX_LIFT } from "@/lib/ai/copilotShared";

describe("map attribution sanitiser", () => {
  it("keeps the default: CisTech Map first, then the OpenStreetMap credits", () => {
    const s = sanitizeAttribution(DEFAULT_ATTRIBUTION);
    expect(s.indexOf("CisTech Map")).toBeLessThan(s.indexOf("OpenFreeMap"));
    expect(s).toContain('href="https://maps.collab.name.ng"');
    expect(s).toContain("OpenStreetMap");
    expect(s).toContain('rel="noopener noreferrer"');
  });
  it("removes scripts, event handlers, styles and unsafe links", () => {
    const s = sanitizeAttribution(`<b onclick="x()">Hi</b><script>alert(1)</script><a href="javascript:alert(1)" style="color:red">bad</a><img src=x onerror=alert(1)><iframe src="//e"></iframe>`);
    expect(s).toBe("<b>Hi</b><a>bad</a>");
    expect(s).not.toMatch(/script|onclick|onerror|javascript|style|iframe|img/i);
  });
  it("allows a, b, i, span with safe attributes and escapes text", () => {
    expect(sanitizeAttribution(`<span title="t" class="c">x &amp; y < z</span>`)).toBe('<span title="t">x &amp; y &lt; z</span>');
    expect(sanitizeAttribution(`<a href="https://e.com" target="_top" rel="me">e</a>`)).toBe('<a href="https://e.com">e</a>');
    expect(sanitizeAttribution(`<i>open`)).toBe("<i>open</i>");
  });
  it("falls back to the default when nothing visible is left", () => {
    expect(effectiveAttribution("<script>x</script>")).toContain("CisTech Map");
    expect(effectiveAttribution("")).toContain("CisTech Map");
    expect(effectiveAttribution("<b>Mine</b>")).toBe("<b>Mine</b>");
  });
});

describe("shared map view", () => {
  const view = { west: 3, south: 6, east: 4, north: 7, zoom: 12 };
  it("keeps the view when the place is in view at a similar zoom", () => { expect(needsMove(view, [[3.5, 6.5]], 11)).toBe(false); });
  it("flies when the place is elsewhere (Lagos → Abia)", () => { expect(needsMove(view, [[7.5, 5.4]], 11)).toBe(true); });
  it("flies when the zoom is very different", () => { expect(needsMove({ ...view, zoom: 6 }, [[3.5, 6.5]], 11)).toBe(true); });
});

describe("legend placement", () => {
  it("goes below the toolbar when it fits", () => { expect(legendPosition({ height: 900 }, { left: 12, right: 56, bottom: 400 }, { height: 120 })).toEqual({ left: 12, top: 408 }); });
  it("goes beside the toolbar on short screens", () => { expect(legendPosition({ height: 600 }, { left: 12, right: 56, bottom: 560 }, { height: 30 })).toEqual({ left: 64, bottom: 16 }); });
  it("sits bottom-left without a toolbar", () => { expect(legendPosition({ height: 600 }, null, { height: 30 })).toEqual({ left: 12, bottom: 56 }); });
  it("docks the horizontal legend at the attribution inset", () => {
    expect(legendPosition({ height: 600 }, { left: 12, right: 56, bottom: 400 }, { height: 30 }, 36, true)).toEqual({ left: 12, bottom: 36 });
  });
  it("keeps the horizontal legend beside a toolbar that occupies the footer", () => {
    expect(legendPosition({ height: 600 }, { left: 12, right: 56, bottom: 580 }, { height: 30 }, 36, true)).toEqual({ left: 64, bottom: 36 });
  });
});

describe("private trip zones", () => {
  it("no-go warns and alarms; restricted only warns", () => {
    expect(privateZoneDecision("no_go", "alarm", "enter")).toEqual({ warn: true, alarm: true });
    expect(privateZoneDecision("restricted", "alarm", "enter")).toEqual({ warn: true, alarm: false });
    expect(privateZoneDecision("restricted", "outside_hours", "enter")).toEqual({ warn: false, alarm: false });
    expect(privateZoneDecision("watch", "notified", "enter")).toEqual({ warn: false, alarm: false });
    expect(privateZoneDecision("no_go", "alarm", "exit")).toEqual({ warn: false, alarm: false });
    expect(privateZoneDecision("no_go", "alarm", "dwell")).toEqual({ warn: false, alarm: true });
  });
  it("tells the traveller to acknowledge", () => { expect(travellerWarningText({ type: "corridor", name: "X" })).toMatch(/Acknowledge/); });
});

describe("departures range", () => {
  it("validates, orders and caps the dates", () => {
    expect(cleanDepartureRange({ date_from: "2026-12-10", date_to: "2026-12-01", time_from: "06:00", time_to: "25:00" })).toEqual({ fromDate: "2026-12-01", toDate: "2026-12-10", fromTime: "06:00", toTime: undefined });
    expect(cleanDepartureRange({ date_from: "2026-01-01", date_to: "2026-12-31" }).toDate).toBe("2026-01-31");
    expect(cleanDepartureRange({ date_from: "x' or 1=1" })).toEqual({ fromDate: undefined, toDate: undefined, fromTime: undefined, toTime: undefined });
  });
});

describe("assistant launcher", () => {
  const vw = 1024, vh = 470, tab = { w: 12, h: 44 };
  it("stays bottom-right when page content fills the right edge", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ left: 900, top: 60 + i * 30, right: 1010, bottom: 80 + i * 30 }));
    const p = placeLauncher({ edge: "right", ratio: 1 }, 40, tab, vw, vh, [], rows)!;
    expect(p.y).toBeGreaterThanOrEqual(vh - 40 - 12 - LAUNCHER_MAX_LIFT);
  });
  it("never jumps to the other edge because of page content (short desktop window)", () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({ left: 40, top: 60 + i * 30, right: 1010, bottom: 80 + i * 30 }));
    const p = placeLauncher({ edge: "right", ratio: 1 }, 40, tab, vw, vh, [], rows)!;
    expect(p).toMatchObject({ x: vw - 40 - 12, y: vh - 40 - 12, edge: "right" });
    expect(p.tab).toBeUndefined();
  });
  it("on a phone, a form under the spot gets the slim tab instead of being covered", () => {
    const fields = Array.from({ length: 30 }, (_, i) => ({ left: 16, top: 60 + i * 28, right: 374, bottom: 84 + i * 28 }));
    const p = placeLauncher({ edge: "right", ratio: 1 }, 40, tab, 390, 844, [], fields)!;
    expect(p.tab).toBe(true);
  });
  it("lifts just above a footer bar", () => {
    const p = placeLauncher({ edge: "right", ratio: 1 }, 40, tab, vw, vh, [{ left: 0, top: 430, right: 1024, bottom: 470 }], [])!;
    expect(p.y + 40).toBeLessThanOrEqual(430 - 8);
    expect(p.y).toBeGreaterThan(330);
  });
});

describe("trip legend status", () => {
  it("maps boarding and arrived from the trip status", () => {
    expect(tripLegendStatus({ status: "boarding" })).toBe("boarding");
    expect(tripLegendStatus({ status: "arrived" })).toBe("arrived");
  });
  it("marks a departed trip running late when elapsed time is well past the expected duration", () => {
    const departedAt = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
    expect(tripLegendStatus({ status: "departed", departedAt, expectedMinutes: 60, progress: 0.4 })).toBe("delayed");
  });
  it("keeps an on-time departed trip as on route", () => {
    const departedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    expect(tripLegendStatus({ status: "departed", departedAt, expectedMinutes: 120, progress: 0.3 })).toBe("on_route");
  });
});
