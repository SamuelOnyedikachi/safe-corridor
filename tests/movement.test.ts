import { describe, expect, it } from "vitest";
import { clean, coTravel, detectSegments, etaLabel, isSameVehicle, type RawPoint, type TrackPoint } from "@/lib/movement/detect";
import { estimateEta } from "@/lib/routing";

const LAT = 6.5, M_PER_DEG_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);
const T0 = Date.UTC(2026, 11, 7, 7, 0, 0);

/** A track along a straight east-west road: [seconds, km/h] legs, one fix every 10 s. */
function track(legs: [number, number][], opts: { lat?: number; jitterM?: number; seed?: number } = {}): RawPoint[] {
  const pts: RawPoint[] = []; let t = T0, x = 3.35 * M_PER_DEG_LON; let s = opts.seed ?? 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  for (const [secs, kph] of legs) {
    for (let i = 0; i < secs; i += 10) {
      x += (kph / 3.6) * 10; t += 10_000;
      const j = opts.jitterM ?? 0;
      pts.push({ t, lon: (x + rnd() * j) / M_PER_DEG_LON, lat: (opts.lat ?? LAT) + (rnd() * j) / 110_574, acc: 15 });
    }
  }
  return pts;
}

describe("ride detection", () => {
  it("treats a danfo ride with short stops as one ride", () => {
    const raw = track([[120, 4], [300, 40], [180, 0], [300, 35], [120, 0], [240, 45], [600, 0]]);
    const segs = detectSegments(clean(raw), T0 + 3 * 3_600_000);
    expect(segs).toHaveLength(1);
    expect(segs[0].stops).toBe(2);
    expect(segs[0].open).toBe(false);
    expect(segs[0].distanceM).toBeGreaterThan(8_000);
  });
  it("splits when a stop is longer than five minutes", () => {
    const raw = track([[300, 40], [420, 0], [300, 40], [600, 0]]);
    expect(detectSegments(clean(raw), T0 + 3 * 3_600_000)).toHaveLength(2);
  });
  it("ignores GPS jitter while standing still and walking", () => {
    expect(detectSegments(clean(track([[1800, 0]], { jitterM: 25 })), T0 + 3_600_000)).toHaveLength(0);
    expect(detectSegments(clean(track([[1800, 5]], { jitterM: 10 })), T0 + 3_600_000)).toHaveLength(0);
  });
  it("drops points with poor accuracy and single GPS jumps", () => {
    const raw = track([[600, 0]]);
    raw[20] = { ...raw[20], lon: raw[20].lon + 0.05 };
    raw.push({ ...raw[10], t: raw[10].t + 1, acc: 500 });
    expect(detectSegments(clean(raw), T0 + 3_600_000)).toHaveLength(0);
  });
  it("keeps the latest ride open while it is still moving", () => {
    const raw = track([[400, 40]]);
    const segs = detectSegments(clean(raw), raw[raw.length - 1].t + 20_000);
    expect(segs).toHaveLength(1);
    expect(segs[0].open).toBe(true);
  });
});

describe("co-travel", () => {
  const rider = clean(track([[600, 40]]));
  const asTrack = (pts: RawPoint[]): TrackPoint[] => pts.map((p) => ({ t: p.t + 3_000, at: [p.lon, p.lat], kph: 40, heading: 90 }));
  it("suggests the same vehicle after 2 km together", () => {
    const c = coTravel(rider, asTrack(track([[600, 40]], { lat: LAT + 0.0001 })));
    expect(c.matchedM).toBeGreaterThan(2_000);
    expect(isSameVehicle(c)).toBe(true);
  });
  it("does not match a vehicle on a parallel road 300 m away", () => {
    expect(isSameVehicle(coTravel(rider, asTrack(track([[600, 40]], { lat: LAT + 0.003 }))))).toBe(false);
  });
  it("does not match a short stretch together", () => {
    const short = asTrack(track([[600, 40]], { lat: LAT + 0.0001 })).slice(0, 15);
    expect(isSameVehicle(coTravel(rider, short))).toBe(false);
  });
});

describe("family ETA", () => {
  it("speaks in minutes with the traveller's first name", () => {
    expect(etaLabel(4.2, 900, "David")).toBe("4 min from David");
    expect(etaLabel(0.5, 200, "David")).toBe("Arriving now");
    expect(etaLabel(10, 40, "David")).toBe("Arriving now");
    expect(etaLabel(75, 40_000, "Ada")).toBe("1 h 15 min from Ada");
  });
  it("walks when close and drives when farther", () => {
    const a: [number, number] = [3.35, 6.5];
    expect(estimateEta(a, [3.355, 6.5]).mode).toBe("walk");
    expect(estimateEta(a, [3.45, 6.5]).mode).toBe("drive");
    expect(estimateEta(a, [3.355, 6.5]).minutes).toBeGreaterThan(5);
  });
});
