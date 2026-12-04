import { describe, expect, it } from "vitest";
import {
  EMPTY_STATE, actionFor, advisoryDepthM, buildZoneGeom, dwellDue, lagosMinute, marginsFor, outcomeFor, parkDepthM, parseHhmm, hhmm,
  stepPark, stepZone, windowLabel, zoneActiveAt, zoneAppliesTo, zoneDepthM, type ZoneState,
} from "@/lib/geofence/core";
import { destination } from "@/lib/mapTools";
import type { LngLat } from "@/lib/geo";

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0); // 10:00 WAT
const at = (min: number) => new Date(T0 + min * 60_000);
const cfg = { enterM: 25, exitM: 60 };

function run(depths: [number, number][], c: Parameters<typeof stepZone>[2] = cfg, start: ZoneState = EMPTY_STATE) {
  let st = start;
  const events: { type: string; at: Date }[] = [];
  for (const [min, d] of depths) { const r = stepZone(st, { at: at(min), depthM: d }, c); st = r.state; events.push(...r.events); }
  return { st, events };
}

describe("geofence state machine", () => {
  it("needs two consecutive inside fixes, and dates the entry to the first", () => {
    const one = run([[0, 100]]);
    expect(one.events).toEqual([]);
    expect(one.st.inside).toBe(false);
    expect(one.st.pending).toBe("in");
    const two = run([[0, 100], [1, 100]]);
    expect(two.events).toEqual([{ type: "enter", at: at(0) }]);
    expect(two.st.inside).toBe(true);
    expect(two.st.enteredAt).toEqual(at(0));
  });

  it("ignores GPS jitter on the edge (hysteresis)", () => {
    // Bouncing between 10 m inside and 40 m outside never counts as entering (needs 25 m) nor, once inside, leaving (needs 60 m).
    expect(run([[0, 10], [1, -40], [2, 10], [3, 20]]).events).toEqual([]);
    const inside = run([[0, 100], [1, 100], [2, -40], [3, 10], [4, -50], [5, 5]]);
    expect(inside.events.map((e) => e.type)).toEqual(["enter"]);
    expect(inside.st.inside).toBe(true);
  });

  it("a single stray fix does not confirm a change (debounce)", () => {
    const r = run([[0, 100], [1, 100], [2, -200], [3, 50], [4, -200]]);
    expect(r.events.map((e) => e.type)).toEqual(["enter"]);
    const out = run([[0, 100], [1, 100], [2, -200], [3, -200]]);
    expect(out.events).toEqual([{ type: "enter", at: at(0) }, { type: "exit", at: at(2) }]);
    expect(out.st.inside).toBe(false);
  });

  it("never alerts on late or replayed fixes", () => {
    const { st } = run([[0, 100], [1, 100]]);
    // An old fix arriving now (late), the same fix again (replay) and an earlier timestamp are all ignored.
    expect(stepZone(st, { at: at(5), depthM: -500, late: true }, cfg)).toMatchObject({ events: [], changed: false });
    expect(stepZone(st, { at: at(1), depthM: -500 }, cfg)).toMatchObject({ events: [], changed: false });
    expect(stepZone(st, { at: at(0.5), depthM: -500 }, cfg)).toMatchObject({ events: [], changed: false });
    const replay = run([[2, -500], [2, -500], [1, -500]], cfg, st);
    expect(replay.events).toEqual([]);
    expect(replay.st.inside).toBe(true);
  });

  it("restarts a half-confirmed change after a long gap", () => {
    const r = run([[0, 100], [30, 100]]);
    expect(r.events).toEqual([]);
    expect(r.st.pendingCount).toBe(1);
    expect(r.st.pendingSince).toEqual(at(30));
  });

  it("raises one dwell event per visit", () => {
    const c = { ...cfg, dwellMin: 10 };
    const r = run([[0, 100], [1, 100], [5, 100], [10, 100], [11, 100], [20, 100]], c);
    expect(r.events.map((e) => e.type)).toEqual(["enter", "dwell"]);
    expect(r.events[1].at).toEqual(at(10));
    // Leaving and coming back arms it again.
    const again = run([[30, -200], [31, -200], [32, 100], [33, 100], [44, 100]], c, r.st);
    expect(again.events.map((e) => e.type)).toEqual(["exit", "enter", "dwell"]);
  });

  it("dwellDue works from the timer alone (worker tick)", () => {
    const st: ZoneState = { ...EMPTY_STATE, inside: true, enteredAt: at(0) };
    expect(dwellDue(st, at(9), 10)).toBe(0);
    expect(dwellDue(st, at(12), 10)).toBe(12);
    expect(dwellDue({ ...st, dwellAlertedAt: at(11) }, at(30), 10)).toBe(0);
    expect(dwellDue(st, at(60), null)).toBe(0);
  });
});

describe("active windows and outcomes", () => {
  it("handles a window across midnight in Lagos time", () => {
    const night = { activeFromMin: 22 * 60, activeToMin: 5 * 60 };
    const wat = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 4, h - 1, m)); // WAT = UTC+1
    expect(lagosMinute(wat(23, 30))).toBe(23 * 60 + 30);
    expect(zoneActiveAt(night, wat(23))).toBe(true);
    expect(zoneActiveAt(night, wat(2))).toBe(true);
    expect(zoneActiveAt(night, wat(4, 59))).toBe(true);
    expect(zoneActiveAt(night, wat(5))).toBe(false);
    expect(zoneActiveAt(night, wat(12))).toBe(false);
    expect(zoneActiveAt({ activeFromMin: 8 * 60, activeToMin: 18 * 60 }, wat(12))).toBe(true);
    expect(zoneActiveAt({ activeFromMin: null, activeToMin: null }, wat(3))).toBe(true);
    expect(zoneActiveAt({ active: false, activeFromMin: null, activeToMin: null }, wat(3))).toBe(false);
    expect(windowLabel(night)).toBe("22:00–05:00 WAT");
    expect(parseHhmm("22:00")).toBe(1320);
    expect(parseHhmm("24:00")).toBeNull();
    expect(hhmm(305)).toBe("05:05");
  });

  it("no-go and restricted zones alarm, watch zones only notify", () => {
    expect(actionFor("no_go", "notify")).toBe("alarm");
    expect(actionFor("restricted")).toBe("alarm");
    expect(actionFor("watch", "alarm")).toBe("notify");
    expect(actionFor("custom", "alarm")).toBe("alarm");
    expect(actionFor("custom")).toBe("notify");
    const base = { action: "alarm", alertEnter: true, alertExit: false, dwellMin: null, activeFromMin: null, activeToMin: null };
    const enter = { type: "enter" as const, at: at(0) };
    expect(outcomeFor({ ...base, kind: "no_go" }, enter)).toBe("alarm");
    expect(outcomeFor({ ...base, kind: "watch", action: "notify" }, enter)).toBe("notified");
    expect(outcomeFor({ ...base, kind: "no_go" }, { type: "exit", at: at(0) })).toBe("logged");
    expect(outcomeFor({ ...base, kind: "no_go", activeFromMin: 22 * 60, activeToMin: 5 * 60 }, enter)).toBe("outside_hours");
  });

  it("applies-to rules: operator zones stay with their operator", () => {
    const trip = { tenantId: "A", routeId: "R1" };
    expect(zoneAppliesTo({ tenantId: null, appliesTo: "all", appliesTenantId: null, appliesRouteId: null }, trip)).toBe(true);
    expect(zoneAppliesTo({ tenantId: "B", appliesTo: "all", appliesTenantId: null, appliesRouteId: null }, trip)).toBe(false);
    expect(zoneAppliesTo({ tenantId: null, appliesTo: "operator", appliesTenantId: "A", appliesRouteId: null }, trip)).toBe(true);
    expect(zoneAppliesTo({ tenantId: null, appliesTo: "operator", appliesTenantId: "B", appliesRouteId: null }, trip)).toBe(false);
    expect(zoneAppliesTo({ tenantId: "A", appliesTo: "route", appliesTenantId: null, appliesRouteId: "R1" }, trip)).toBe(true);
    expect(zoneAppliesTo({ tenantId: "A", appliesTo: "route", appliesTenantId: null, appliesRouteId: "R2" }, trip)).toBe(false);
  });
});

describe("zone geometry", () => {
  const abuja: LngLat = [7.4951, 9.0579];
  it("builds a circle as a ring and measures signed depth", () => {
    const r = buildZoneGeom({ shape: "circle", center: abuja, radiusM: 1000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.geom.ring.length).toBe(64);
    expect(r.geom.radiusM).toBe(1000);
    expect(zoneDepthM(r.geom, abuja)).toBeCloseTo(1000, 0);
    expect(zoneDepthM(r.geom, destination(abuja, 1500, 90))).toBeCloseTo(-500, -1);
  });

  it("measures polygon depth inside and outside", () => {
    const ring: LngLat[] = [[7.4, 9.0], [7.5, 9.0], [7.5, 9.1], [7.4, 9.1]];
    const r = buildZoneGeom({ shape: "polygon", ring: [...ring, ring[0]] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.geom.ring.length).toBe(4); // closing point dropped
    expect(zoneDepthM(r.geom, [7.45, 9.05])).toBeGreaterThan(5000);
    expect(zoneDepthM(r.geom, [7.45, 9.12])).toBeLessThan(-2000);
    expect(zoneDepthM(r.geom, [8.5, 9.05])).toBeLessThan(-100_000); // far away: cheap bound
  });

  it("rejects bad shapes", () => {
    expect(buildZoneGeom({ shape: "polygon", ring: [[7.4, 9.0], [7.5, 9.0]] }).ok).toBe(false);
    expect(buildZoneGeom({ shape: "circle", center: [-0.1, 51.5], radiusM: 1000 }).ok).toBe(false); // London: outside Nigeria
    expect(buildZoneGeom({ shape: "polygon", ring: [[3, 4], [14, 4], [14, 14], [3, 14]] }).ok).toBe(false); // too large
  });

  it("small zones get a smaller entry margin", () => {
    expect(marginsFor({ shape: "circle", radiusM: 60, ring: [] }).enterM).toBe(15);
    expect(marginsFor({ shape: "circle", radiusM: 2000, ring: [] })).toEqual({ enterM: 25, exitM: 60 });
  });

  it("advisory drawings: polygons, 300 m road bands and 500 m markers", () => {
    const line = { geometry: { type: "LineString", coordinates: [[7.4, 9.0], [7.5, 9.0]] } };
    expect(advisoryDepthM([line], [7.45, 9.0])).toBeCloseTo(300, 0);
    expect(advisoryDepthM([line], destination([7.45, 9.0], 1000, 0))).toBeLessThan(-600);
    const pt = { geometry: { type: "Point", coordinates: [7.45, 9.0] } };
    expect(advisoryDepthM([pt], destination([7.45, 9.0], 200, 0))).toBeCloseTo(300, 0);
    const poly = { geometry: { type: "Polygon", coordinates: [[[7.4, 9.0], [7.5, 9.0], [7.5, 9.1], [7.4, 9.1], [7.4, 9.0]]] } };
    expect(advisoryDepthM([poly, pt], [7.45, 9.05])).toBeGreaterThan(5000);
    expect(advisoryDepthM([], [7.45, 9.05])).toBe(-Infinity);
  });
});

describe("auto-departure from the origin park", () => {
  const park = { lon: 7.0498, lat: 4.8156, radiusM: 400 };
  const pos = (m: number): LngLat => destination([park.lon, park.lat], m, 0);
  const walk = (dists: number[]) => {
    let st = EMPTY_STATE; const ev: string[] = [];
    dists.forEach((d, i) => { const r = stepPark(st, { at: at(i), depthM: parkDepthM(park, pos(d)) }); st = r.state; ev.push(...r.events.map((e) => e.type)); });
    return { st, ev };
  };
  it("one fix at the park registers the vehicle inside", () => {
    expect(walk([100]).st.inside).toBe(true);
  });
  it("departs only after three fixes well beyond the park", () => {
    expect(walk([100, 900, 1000]).ev).toEqual(["enter"]);
    expect(walk([100, 900, 1000, 1200]).ev).toEqual(["enter", "exit"]);
  });
  it("a trip to the fuel station across the road does not depart", () => {
    expect(walk([100, 600, 650, 600, 300]).ev).toEqual(["enter"]);
  });
  it("a vehicle never seen at the park is never auto-departed", () => {
    expect(walk([5000, 6000, 7000, 8000]).ev).toEqual([]);
  });
});
