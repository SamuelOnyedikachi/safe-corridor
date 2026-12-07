import { describe, it, expect } from "vitest";
import { haversineM, distanceToPath, pointInPolygon, pathLengthM, simplify, type LngLat } from "@/lib/geo";
import { encrypt, decrypt, ticketToken, checkTicketToken, hmac } from "@/lib/crypto";
import { normalizeNgPhone, maskPhone } from "@/lib/phone";
import { computeLevel } from "@/lib/verification";
import { evaluateFix, evaluateTick, nextEscalation, corridorActive, DEFAULTS, type CorridorLike } from "@/lib/rules";
import { canViewManifest, canExportManifestPdf, homeFor } from "@/lib/permissions";
import { starName, starPhone, starNin, isPiiField } from "@/lib/manifestPii";
import { sanitizeNote } from "@/lib/tripNotes";
import { depositFor } from "@/lib/cashDesk";
import { toDark } from "@/lib/map/darkStyle";
import { nearestTown } from "@/lib/towns";
import type { Viewer } from "@/lib/auth";

const lagosIbadan: LngLat[] = [[3.3792, 6.5244], [3.6476, 6.8322], [3.947, 7.3775]];

describe("geo", () => {
  it("measures Lagos to Ibadan about 110-130 km straight", () => { const d = haversineM([3.3792, 6.5244], [3.947, 7.3775]) / 1000; expect(d).toBeGreaterThan(100); expect(d).toBeLessThan(130); });
  it("distance to path is ~0 on the path and grows off it", () => {
    expect(distanceToPath([3.6476, 6.8322], lagosIbadan).distanceM).toBeLessThan(1);
    expect(distanceToPath([3.75, 6.8322], lagosIbadan).distanceM).toBeGreaterThan(5000);
  });
  it("progress rises along the path", () => {
    expect(distanceToPath([3.3792, 6.5244], lagosIbadan).progress).toBeLessThan(0.05);
    expect(distanceToPath([3.947, 7.3775], lagosIbadan).progress).toBeGreaterThan(0.95);
  });
  it("point in polygon", () => {
    const sq: LngLat[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(pointInPolygon([0.5, 0.5], sq)).toBe(true); expect(pointInPolygon([1.5, 0.5], sq)).toBe(false);
  });
  it("simplify keeps ends and drops collinear points", () => {
    const line: LngLat[] = Array.from({ length: 100 }, (_, i) => [3 + i * 0.01, 6 + i * 0.01]);
    const s = simplify(line); expect(s.length).toBe(2); expect(s[0]).toEqual([3, 6]);
    expect(Math.abs(pathLengthM(s) - pathLengthM(line))).toBeLessThan(5);
  });
  it("nearest town", () => { expect(nearestTown([3.95, 7.38]).name).toBe("Ibadan"); });
});

describe("crypto", () => {
  it("round-trips and randomises", () => { const a = encrypt("Ngozi Eze"), b = encrypt("Ngozi Eze"); expect(a).not.toBe(b); expect(decrypt(a)).toBe("Ngozi Eze"); });
  it("rejects tampered ciphertext", () => { const a = encrypt("x"); const parts = a.split("."); parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("A") ? "BB" : "AA"); expect(() => decrypt(parts.join("."))).toThrow(); });
  it("ticket tokens bind to the passenger", () => { const t = ticketToken("p1"); expect(checkTicketToken("p1", t)).toBe(true); expect(checkTicketToken("p2", t)).toBe(false); });
  it("hmac differs by purpose", () => { expect(hmac("a", "x")).not.toBe(hmac("a", "y")); });
});

describe("phone", () => {
  it("normalises Nigerian formats", () => {
    expect(normalizeNgPhone("0803 123 4567")).toBe("2348031234567");
    expect(normalizeNgPhone("+234 803 123 4567")).toBe("2348031234567");
    expect(normalizeNgPhone("8031234567")).toBe("2348031234567");
    expect(normalizeNgPhone("12345")).toBeNull();
  });
  it("masks", () => { expect(maskPhone("2348031234567")).not.toContain("1234"); });
});

describe("verification levels", () => {
  it("picks the highest proof", () => {
    expect(computeLevel({})).toBe(0); expect(computeLevel({ nokConfirmed: true })).toBe(1);
    expect(computeLevel({ nokConfirmed: true, passengerPhoneOtp: true })).toBe(2); expect(computeLevel({ ninVerified: true })).toBe(3);
  });
});

describe("rules", () => {
  const fix = (lon: number, lat: number, speed = 60, event?: string) => ({ at: new Date(), lon, lat, speedKph: speed, event });
  it("flags deviation beyond buffer only when departed and fresh", () => {
    // One off-route fix is not enough (GPS glitches); two fresh fixes at least a minute apart are.
    expect(evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.75, 6.83) }).triggers).toHaveLength(0);
    const earlier = { at: new Date(Date.now() - 90_000), lon: 3.749, lat: 6.829 };
    expect(evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.75, 6.83), recent: [earlier, { at: new Date(), lon: 3.75, lat: 6.83 }] }).triggers.map((t) => t.trigger)).toContain("deviation");
    expect(evaluateFix({ status: "boarding", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.75, 6.83) }).triggers).toHaveLength(0);
    expect(evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.75, 6.83), late: true }).triggers).toHaveLength(0);
    expect(evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.6476, 6.8322) }).triggers).toHaveLength(0);
  });
  it("maps tracker events", () => {
    const t = (e: string) => evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.6476, 6.8322, 60, e) }).triggers.map((x) => x.trigger);
    expect(t("crash")).toContain("crash"); expect(t("sos")).toContain("panic"); expect(t("jamming")).toContain("tamper");
  });
  it("tracks stop start time", () => {
    const r = evaluateFix({ status: "departed", path: lagosIbadan, bufferM: 1000, prevStoppedSince: null, fix: fix(3.6476, 6.8322, 0) });
    expect(r.stoppedSince).toBeInstanceOf(Date);
  });
  const corridor: CorridorLike = { id: "c", name: "Test", severity: "high", polygon: [[3.5, 6.7], [3.8, 6.7], [3.8, 7.0], [3.5, 7.0]], signalLossMin: 5, longStopMin: 5, activeFromHour: null, activeToHour: null, active: true };
  it("signal loss only inside an active corridor", () => {
    const base = { now: new Date(), status: "departed", stoppedSince: null, parks: [], settings: DEFAULTS, corridors: [corridor] };
    const old = new Date(Date.now() - 7 * 60_000);
    expect(evaluateTick({ ...base, lastFixAt: old, lastPos: [3.6476, 6.8322] }).map((t) => t.trigger)).toContain("signal_loss");
    expect(evaluateTick({ ...base, lastFixAt: old, lastPos: [3.947, 7.3775] })).toHaveLength(0);
  });
  it("long stop ignores parks", () => {
    const base = { now: new Date(), status: "departed", lastFixAt: new Date(), lastPos: [3.947, 7.3775] as LngLat, stoppedSince: new Date(Date.now() - 30 * 60_000), settings: DEFAULTS, corridors: [] };
    expect(evaluateTick({ ...base, parks: [] }).map((t) => t.trigger)).toContain("long_stop");
    expect(evaluateTick({ ...base, parks: [{ lat: 7.3775, lon: 3.947, radiusM: 300 }] })).toHaveLength(0);
  });
  it("night-only corridors respect Lagos hours across midnight", () => {
    const c = { ...corridor, activeFromHour: 17, activeToHour: 7 };
    expect(corridorActive(c, new Date("2026-12-01T22:00:00Z"))).toBe(true);  // 23:00 WAT
    expect(corridorActive(c, new Date("2026-12-01T11:00:00Z"))).toBe(false); // 12:00 WAT
  });
});

describe("escalation ladder", () => {
  const now = new Date();
  const past = new Date(now.getTime() - 1000);
  it("operator → central → managers → reminders", () => {
    expect(nextEscalation({ status: "open", ackDeadline: past, escalationLevel: 0, owningRoom: "operator" }, now, 120)?.action).toBe("escalate_central");
    expect(nextEscalation({ status: "open", ackDeadline: past, escalationLevel: 1, owningRoom: "central" }, now, 120)?.action).toBe("page_managers");
    expect(nextEscalation({ status: "open", ackDeadline: past, escalationLevel: 2, owningRoom: "central" }, now, 120)?.action).toBe("remind");
  });
  it("does nothing before deadline or once acknowledged", () => {
    expect(nextEscalation({ status: "open", ackDeadline: new Date(now.getTime() + 5000), escalationLevel: 0, owningRoom: "operator" }, now, 120)).toBeNull();
    expect(nextEscalation({ status: "acknowledged", ackDeadline: past, escalationLevel: 0, owningRoom: "operator" }, now, 120)).toBeNull();
  });
  it("central-owned incidents skip straight to managers", () => {
    expect(nextEscalation({ status: "open", ackDeadline: past, escalationLevel: 0, owningRoom: "central" }, now, 120)?.action).toBe("page_managers");
  });
});

describe("manifest permissions", () => {
  const v = (role: string, tenantId = "t1", sup = false) => ({ user: {} as never, isSuperAdmin: sup, memberships: [{ tenantId, tenantName: "x", tenantType: "company", role }] }) as unknown as Viewer;
  const trip = { tenantId: "t1" };
  it("operator staff always; central and super admin only during an incident; agency only with a grant", () => {
    expect(canViewManifest(v("park_clerk"), trip, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(v("park_clerk", "t2"), trip, { activeIncident: false, agencyGranted: false })).toBe(false);
    expect(canViewManifest(v("central_operator", "p"), trip, { activeIncident: false, agencyGranted: false })).toBe(false);
    expect(canViewManifest(v("central_operator", "p"), trip, { activeIncident: true, agencyGranted: false })).toBe(true);
    expect(canViewManifest(v("corridor_admin", "p", true), trip, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: true, agencyGranted: false })).toBe(false);
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: true, agencyGranted: true })).toBe(true);
    expect(canViewManifest(v("driver"), trip, { activeIncident: true, agencyGranted: false })).toBe(false);
  });
  it("only a super admin or FRSC officer may export a PDF", () => {
    expect(canExportManifestPdf(v("corridor_admin", "p", true), false)).toBe(true);
    expect(canExportManifestPdf(v("agency_officer", "a"), true)).toBe(true);
    expect(canExportManifestPdf(v("agency_officer", "a"), false)).toBe(false);
    expect(canExportManifestPdf(v("owner_admin"), false)).toBe(false);
    expect(canExportManifestPdf(v("driver"), false)).toBe(false);
    expect(canExportManifestPdf(v("park_clerk"), false)).toBe(false);
  });
  it("super admin can open every trip's manifest, with or without an incident", () => {
    expect(canViewManifest(v("corridor_admin", "p", true), trip, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(v("corridor_admin", "p", true), { tenantId: "other" }, { activeIncident: false, agencyGranted: false })).toBe(true);
  });
  it("assigned driver may open their own trip; an unassigned driver may not", () => {
    const drv = (id: string) => ({ user: { id }, isSuperAdmin: false, memberships: [{ tenantId: "t1", tenantName: "x", tenantType: "company", role: "driver" }] }) as unknown as Viewer;
    expect(canViewManifest(drv("u1"), { tenantId: "t1", driverUserId: "u1" }, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(drv("u2"), { tenantId: "t1", driverUserId: "u1" }, { activeIncident: false, agencyGranted: false })).toBe(false);
  });
  it("FRSC (any status, no incident, never government convoys), and a request-approved agency, may open a manifest", () => {
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: false, agencyGranted: false, isFrsc: true, departed: true })).toBe(true);
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: false, agencyGranted: false, isFrsc: true, departed: false })).toBe(true);
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: true, agencyGranted: false, isFrsc: true, govConvoy: true })).toBe(false);
    expect(canViewManifest(v("agency_officer", "a"), trip, { activeIncident: false, agencyGranted: false, requestApproved: true })).toBe(true);
    expect(canViewManifest(v("central_operator", "p"), trip, { activeIncident: false, agencyGranted: false, requestApproved: true })).toBe(true);
  });
  it("home pages by role", () => { expect(homeFor(v("driver"))).toBe("/app/driver"); expect(homeFor(v("park_clerk"))).toBe("/park"); expect(homeFor(v("central_operator"))).toBe("/dashboard"); expect(homeFor(v("owner_admin"))).toBe("/dashboard"); expect(homeFor(v("control_operator"))).toBe("/control"); expect(homeFor(v("agency_officer"))).toBe("/app/agency"); });
});

describe("manifest masking and notes", () => {
  it("stars names, phones and NIN without leaking the rest", () => {
    expect(starName("Ada Okafor")).toMatch(/^Ada/);
    expect(starName("Ada Okafor")).toContain("*");
    expect(starName("Ada Okafor")).not.toContain("Okafor");
    expect(starPhone("2348030001234")).toMatch(/^234/);
    expect(starPhone("2348030001234")).toContain("*");
    expect(starPhone("2348030001234")).not.toMatch(/0001234/);
    expect(starNin("12345678901")).toContain("*");
    expect(starNin("12345678901")).not.toContain("3456789");
    expect(isPiiField("name")).toBe(true);
    expect(isPiiField("seat")).toBe(false);
  });
  it("strips coordinates from family trip notes", () => {
    expect(sanitizeNote("Near 7.9012, 6.7534 after Lokoja")).toContain("[location hidden]");
    expect(sanitizeNote("Near 7.9012, 6.7534 after Lokoja")).not.toContain("7.9012");
  });
  it("computes a 20% seat deposit", () => {
    expect(depositFor(10_000_00)).toBe(200_000);
  });
});

describe("dark map style", () => {
  it("recolours without mutating the input", () => {
    const style = { version: 8, layers: [{ id: "background", type: "background", paint: { "background-color": "#fff" } }, { id: "water", type: "fill", "source-layer": "water", paint: { "fill-color": "#00f" } }] };
    const d = toDark(style) as { layers: { paint: Record<string, string> }[] };
    expect(d.layers[0].paint["background-color"]).toBe("#0B1426");
    expect(style.layers[0].paint["background-color"]).toBe("#fff");
  });
});

describe("public plate masking", () => {
  it("hides the middle of a plate", async () => {
    const { maskPlate } = await import("@/lib/liveMap");
    expect(maskPlate("LSR-412-XA")).toBe("LSR-•••-XA");
    expect(maskPlate("TST-1")).toBe("TST-•••");
    expect(maskPlate("ABC123DE")).toBe("ABC•••DE");
  });
});
