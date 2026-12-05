/**
 * Map replay: frame building and interpolation (pure), chunk merging and windows, the zone-activity question parser,
 * and on the test database: the history triggers (trip status timeline, geofence revisions, advisory end times),
 * replay scoping (never more than the live map for that role), Query area at a past moment and the zone_activity tool.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  CHUNK_MS, HOLD_MS, HOUR, MIN, advance, chunkStarts, clampWindow, downsample, frameAt, fromWatInput, incidentPhase, isLoaded, jumpMs, markersIn,
  mergeChunks, mergeRanges, nextMarker, positionAt, statusAt, toWatInput, trailAt, validAt, type ReplayChunk, type ReplayPoint, type ReplayTrack,
} from "@/lib/replay/core";
import { parseClock, parseDay, parseZoneActivity, routeQuestion, zoneNameIn } from "@/lib/ai/copilotShared";
import { zoneWindow } from "@/lib/replay/zoneActivity";

const T0 = Date.parse("2026-12-05T09:00:00Z"); // 10:00 WAT
const track = (key: string, pts: ReplayPoint[], status: [number, string][] = [[T0 - HOUR, "departed"]], over: Partial<ReplayTrack> = {}): ReplayTrack => ({
  key, vehicleId: key, tripId: `t-${key}`, tenantId: "a", code: key, plate: key, operator: "Op", kind: "bus", origin: "A", destination: "B", private: false, gov: false, pts, status, ...over,
});
const chunk = (from: number, to: number, over: Partial<ReplayChunk> = {}): ReplayChunk => ({ from, to, tracks: [], incidents: [], zoneEvents: [], zones: [], overlays: [], ...over });

describe("replay core (pure)", () => {
  it("chunks are aligned to the hour and cover the window", () => {
    expect(chunkStarts(T0 + 10 * MIN, T0 + 2 * HOUR + 5 * MIN)).toEqual([T0, T0 + HOUR, T0 + 2 * HOUR]);
    expect(chunkStarts(T0, T0)).toEqual([]);
    expect(CHUNK_MS).toBe(HOUR);
  });
  it("windows are clamped to now, the retention period and the longest request", () => {
    const now = T0 + 10 * HOUR;
    expect(clampWindow(T0, T0 + 20 * HOUR, { now, retentionDays: 90 })).toMatchObject({ from: T0, to: T0 + 6 * HOUR, clipped: true });
    expect(clampWindow(now - 100 * 24 * HOUR, now - 99 * 24 * HOUR, { now, retentionDays: 90 })).toBeNull();
    const w = clampWindow(now - 91 * 24 * HOUR, now - 89.9 * 24 * HOUR, { now, retentionDays: 90 })!;
    expect(w.from).toBe(now - 90 * 24 * HOUR);
    expect(clampWindow(now + HOUR, now + 2 * HOUR, { now, retentionDays: 90 })).toBeNull();
  });
  it("downsampling keeps the first and last fix and one per step", () => {
    const pts: ReplayPoint[] = Array.from({ length: 13 }, (_, i) => [T0 + i * 5000, 7 + i / 1000, 8, 60, 0]);
    const d = downsample(pts, 15_000);
    expect(d[0]).toBe(pts[0]);
    expect(d[d.length - 1]).toBe(pts[12]);
    expect(d.length).toBeLessThan(pts.length);
    const buckets = d.slice(1, -1).map((p) => Math.floor(p[0] / 15_000));
    expect(new Set(buckets).size).toBe(buckets.length);
  });
  it("interpolates between fixes, holds after the last one, and is empty before the first", () => {
    const pts: ReplayPoint[] = [[T0, 7.0, 8.0, 60, null], [T0 + 2 * MIN, 7.02, 8.0, 80, null], [T0 + 4 * MIN, 7.02, 8.02, 70, null]];
    const mid = positionAt(pts, T0 + MIN)!;
    expect(mid.p[0]).toBeCloseTo(7.01, 6);
    expect(mid.p[1]).toBeCloseTo(8.0, 6);
    expect(mid.speed).toBeCloseTo(70, 6);
    expect(mid.heading).toBeGreaterThan(85); // heading east
    expect(mid.heading).toBeLessThan(95);
    expect(mid.stale).toBe(false);
    expect(positionAt(pts, T0 - 1)).toBeNull();
    const held = positionAt(pts, T0 + 4 * MIN + 5 * MIN)!;
    expect(held.p).toEqual([7.02, 8.02]);
    expect(held.stale).toBe(true);
    expect(positionAt(pts, T0 + 4 * MIN + HOLD_MS + 1)).toBeNull();
    // A gap longer than MAX_GAP_MS is not interpolated: the vehicle waits at the earlier fix.
    const gap: ReplayPoint[] = [[T0, 7, 8, 0, 90], [T0 + 40 * MIN, 7.5, 8, 0, 90]];
    expect(positionAt(gap, T0 + 5 * MIN)!.p).toEqual([7, 8]);
    expect(positionAt(gap, T0 + 20 * MIN)).toBeNull();
  });
  it("the trail ends exactly where the vehicle is drawn", () => {
    const pts: ReplayPoint[] = Array.from({ length: 10 }, (_, i) => [T0 + i * MIN, 7 + i * 0.01, 8, 60, 90]);
    const tr = trailAt(pts, T0 + 4.5 * MIN, 3 * MIN);
    expect(tr[tr.length - 1]![0]).toBeCloseTo(7.045, 6);
    expect(tr.length).toBe(4); // fixes at 2, 3 and 4 min, then the interpolated point
    expect(trailAt(pts, T0 - MIN)).toEqual([]);
  });
  it("status and incident phases follow their timestamps", () => {
    expect(statusAt([[T0, "boarding"], [T0 + 10 * MIN, "departed"], [T0 + 90 * MIN, "arrived"]], T0 + 30 * MIN)).toBe("departed");
    expect(statusAt([[T0, "boarding"]], T0 - 1)).toBeNull();
    const inc = { at: T0, ackAt: T0 + 2 * MIN, confirmedAt: T0 + 5 * MIN, closedAt: T0 + 20 * MIN, status: "closed" };
    expect(incidentPhase(inc, T0 - 1)).toBeNull();
    expect(incidentPhase(inc, T0 + MIN)).toBe("open");
    expect(incidentPhase(inc, T0 + 3 * MIN)).toBe("acknowledged");
    expect(incidentPhase(inc, T0 + 6 * MIN)).toBe("confirmed");
    expect(incidentPhase(inc, T0 + 20 * MIN)).toBeNull();
    expect(incidentPhase({ at: T0, ackAt: null, confirmedAt: null, closedAt: null, status: "false_alarm" }, T0 + MIN)).toBeNull();
    expect(validAt({ from: T0, to: T0 + HOUR }, T0 + HOUR)).toBe(false);
  });
  it("builds the frame at a moment: vehicles, active incidents, recent zone events, zones by revision", () => {
    const data = {
      tracks: [
        track("v1", [[T0, 7, 8, 60, 90], [T0 + 10 * MIN, 7.1, 8, 60, 90]]),
        track("v2", [[T0 - 6 * MIN, 6, 7, 0, 0], [T0 - 5 * MIN, 6, 7, 0, 0]], [[T0 - HOUR, "departed"], [T0 + MIN, "arrived"]]),
      ],
      incidents: [{ id: "i1", at: T0 + 2 * MIN, lon: 7.02, lat: 8, trigger: "geofence", label: "Geofence", severity: "high", ackAt: null, confirmedAt: null, closedAt: T0 + 30 * MIN, status: "closed", tripId: "t-v1", code: null, plate: "v1", operator: "Op" }],
      zoneEvents: [
        { id: "z1", at: T0 + 3 * MIN, lon: 7.03, lat: 8, zoneType: "geofence", zone: "Z", geofenceId: "g1", event: "enter", outcome: "alarm", tripId: "t-v1", plate: "v1", code: null, private: false },
        { id: "z0", at: T0 - 40 * MIN, lon: 7.03, lat: 8, zoneType: "geofence", zone: "Z", geofenceId: "g1", event: "exit", outcome: "logged", tripId: "t-v1", plate: "v1", code: null, private: false },
      ],
      zones: [
        { id: "g1", rev: 1, name: "Z", kind: "watch", color: "#000", severity: "low", hours: "", from: T0 - HOUR, to: T0 + 4 * MIN, ring: [[7, 8], [7.1, 8], [7.1, 8.1]] as [number, number][], center: [7.05, 8.05] as [number, number], tenantId: null },
        { id: "g1", rev: 2, name: "Z bigger", kind: "watch", color: "#000", severity: "low", hours: "", from: T0 + 4 * MIN, to: null, ring: [[7, 8], [7.2, 8], [7.2, 8.2]] as [number, number][], center: [7.1, 8.1] as [number, number], tenantId: null },
      ],
      overlays: [],
    };
    const f = frameAt(data, T0 + 3.5 * MIN);
    expect(f.vehicles.map((v) => v.key)).toEqual(["v1"]); // v2 arrived and its last fix is stale
    expect(f.vehicles[0]!.incident).toBe(true);
    expect(f.vehicles[0]!.p[0]).toBeCloseTo(7.035, 6);
    expect(f.incidents.map((i) => i.id)).toEqual(["i1"]);
    expect(f.incidents[0]!.fresh).toBe(true);
    expect(f.zoneEvents.map((e) => e.id)).toEqual(["z1"]);
    expect(f.zones.map((z) => z.rev)).toEqual([1]);
    expect(frameAt(data, T0 + 5 * MIN).zones.map((z) => z.rev)).toEqual([2]);
    expect(frameAt(data, T0 + 31 * MIN).incidents).toEqual([]);
  });
  it("merges chunks: tracks joined across hours without duplicates, loaded ranges united", () => {
    const a = chunk(T0, T0 + HOUR, { tracks: [track("v1", [[T0 + 50 * MIN, 7, 8, 1, 1], [T0 + 59 * MIN, 7.1, 8, 1, 1]])] });
    const b = chunk(T0 + HOUR, T0 + 2 * HOUR, { tracks: [track("v1", [[T0 + 59 * MIN, 7.1, 8, 1, 1], [T0 + 61 * MIN, 7.2, 8, 1, 1]], [[T0 + 60 * MIN, "arrived"]])] });
    const m = mergeChunks([b, a]);
    expect(m.tracks).toHaveLength(1);
    expect(m.tracks[0]!.pts.map((p) => p[0])).toEqual([T0 + 50 * MIN, T0 + 59 * MIN, T0 + 61 * MIN]);
    expect(m.tracks[0]!.status.map((s) => s[1])).toEqual(["departed", "arrived"]);
    expect(m.loaded).toEqual([[T0, T0 + 2 * HOUR]]);
    expect(isLoaded(m.loaded, T0 + 10 * MIN, T0 + 90 * MIN)).toBe(true);
    expect(isLoaded(m.loaded, T0 + 10 * MIN, T0 + 3 * HOUR)).toBe(false);
    expect(mergeRanges([[5, 6], [1, 2], [2, 3]])).toEqual([[1, 3], [5, 6]]);
  });
  it("scrubber markers, step-to-event, playback advance and jump sizes", () => {
    const data = {
      incidents: [{ id: "i", at: T0 + 10 * MIN, severity: "high", label: "Panic" }],
      zoneEvents: [{ id: "z", at: T0 + 5 * MIN, outcome: "notified", event: "enter", zone: "Z" }],
    } as never;
    const mk = markersIn(data, T0, T0 + HOUR);
    expect(mk.map((m) => [m.kind, m.tone])).toEqual([["zone", "warn"], ["incident", "alert"]]);
    expect(nextMarker(mk, T0, 1)).toBe(T0 + 5 * MIN);
    expect(nextMarker(mk, T0 + 5 * MIN, 1)).toBe(T0 + 10 * MIN);
    expect(nextMarker(mk, T0 + 10 * MIN, 1)).toBeNull();
    expect(nextMarker(mk, T0 + 10 * MIN, -1)).toBe(T0 + 5 * MIN);
    expect(advance(T0, 1000, 60, T0 + HOUR)).toEqual([T0 + MIN, false]);
    expect(advance(T0, 1000, 600, T0 + 5 * MIN)).toEqual([T0 + 5 * MIN, true]);
    expect(jumpMs(1)).toBe(MIN);
    expect(jumpMs(60)).toBe(10 * MIN);
  });
  it("WAT date/time inputs round-trip", () => {
    expect(toWatInput(T0)).toBe("2026-12-05T10:00");
    expect(fromWatInput("2026-12-05T10:00")).toBe(T0);
    expect(fromWatInput("nonsense")).toBeNull();
  });
});

describe("zone activity questions (pure)", () => {
  const now = new Date("2026-12-05T17:00:00Z");
  it("parses the zone, the date and a 9–11am window", () => {
    expect(parseZoneActivity("What happened in zone Okene bypass junction between 9 and 11am on 3 Dec?", { now })).toEqual({ tool: "zone_activity", args: { zone: "Okene bypass junction", date: "2026-12-03", from: "09:00", to: "11:00" } });
    expect(parseZoneActivity("what happened at the Lokoja approach zone between 9am and 11am yesterday", { now })?.args).toMatchObject({ zone: "Lokoja approach", date: "2026-12-04" });
    expect(parseZoneActivity('activity in "Old quarry track, Okene" from 21:00 to 23:30', { now })?.args).toMatchObject({ zone: "Old quarry track, Okene", from: "21:00", to: "23:30" });
    expect(parseZoneActivity("events in geofence Ilorin southern approach between 10 and 2pm", { now })?.args).toMatchObject({ from: "10:00", to: "14:00" });
    expect(parseZoneActivity("how many incidents this week", { now })).toBeNull();
  });
  it("defaults to the replay date, and routing prefers the zone tool", () => {
    expect(parseZoneActivity("what happened in zone Okene bypass junction", { replayAt: "2026-12-01T09:30:00Z" })?.args).toEqual({ zone: "Okene bypass junction", date: "2026-12-01" });
    expect(routeQuestion("What happened in zone Okene bypass junction between 9 and 11am?")?.tool).toBe("zone_activity");
    expect(routeQuestion("how many incidents this week")?.tool).toBe("query_metrics");
  });
  it("clock, day and zone-name helpers", () => {
    expect(parseClock("9")).toBe(540);
    expect(parseClock("9", "pm")).toBe(1260);
    expect(parseClock("12am")).toBe(0);
    expect(parseClock("21:15")).toBe(1275);
    expect(parseClock("25")).toBeNull();
    expect(parseDay("on 2026-11-30", "2026-12-05")).toBe("2026-11-30");
    expect(parseDay("on Dec 3rd", "2026-12-05")).toBe("2026-12-03");
    expect(parseDay("on 30 Dec", "2027-01-02")).toBe("2026-12-30");
    expect(zoneNameIn("what happened inside the Kogi Central district zone today?")).toBe("Kogi Central district");
  });
  it("time windows: explicit, the replay hour, or the two hours before now", () => {
    const n = Date.parse("2026-12-05T17:00:00Z");
    expect(zoneWindow({ date: "2026-12-03", from: "09:00", to: "11:00" }, { now: n })).toEqual({ from: Date.parse("2026-12-03T08:00:00Z"), to: Date.parse("2026-12-03T10:00:00Z") });
    expect(zoneWindow({}, { replayAt: "2026-12-05T09:30:00Z", now: n })).toEqual({ from: Date.parse("2026-12-05T08:30:00Z"), to: Date.parse("2026-12-05T09:30:00Z") });
    expect(zoneWindow({}, { now: n })).toEqual({ from: n - 2 * HOUR, to: n });
    expect(zoneWindow({ date: "2026-12-06", from: "09:00", to: "10:00" }, { now: n })).toMatchObject({ error: expect.any(String) });
    expect(zoneWindow({ date: "2026-12-04", from: "22:00", to: "02:00" }, { now: n })).toEqual({ from: Date.parse("2026-12-04T21:00:00Z"), to: Date.parse("2026-12-05T01:00:00Z") });
  });
});

type M = Viewer["memberships"][number];
const mem = (role: string, tenantId: string): M => ({ role, tenantId, tenantName: "x", tenantType: "company" }) as unknown as M;
const viewer = (id: string, memberships: M[] = [], over: Partial<Viewer> = {}): Viewer => ({ user: { id, accountType: "staff", displayName: "T" }, isSuperAdmin: false, memberships, ...over }) as unknown as Viewer;

describe("DB: replay history, scope and queries", () => {
  const t: Record<string, string> = {};
  const trips: Record<string, string> = {};
  const veh: Record<string, string> = {};
  let userId = "", gfOwn = "", gfOther = "", routeA = "";
  const now = Date.now();
  const base = now - 2 * HOUR;
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`delete from geofences where name like 'RP %'`);
    await db.execute(rawSql`delete from incidents where tenant_id in (select id from tenants where slug like 'rp-%')`);
    await db.execute(rawSql`delete from trips where tenant_id in (select id from tenants where slug like 'rp-%')`);
    await db.execute(rawSql`delete from tenants where slug like 'rp-%'`);
    for (const [k, g] of [["a", "operator"], ["b", "operator"], ["priv", "private"], ["gov", "government"]] as const) t[k] = (await db.insert(schema.tenants).values({ name: `RP ${k}`, slug: `rp-${k}`, type: "company", groupKind: g }).returning())[0]!.id;
    userId = (await db.insert(schema.users).values({ username: `rp-${Date.now()}`, displayName: "RP", passwordHash: "x", accountType: "staff" }).returning())[0]!.id;
    routeA = (await db.insert(schema.routes).values({ tenantId: t.a!, name: "RP route", origin: "Okene", destination: "Lokoja", path: [[6.70, 7.80], [6.90, 8.00]], bufferM: 1500, expectedMinutes: 60 }).returning())[0]!.id;
    for (const k of ["a", "b", "priv", "gov"]) {
      veh[k] = (await db.insert(schema.vehicles).values({ tenantId: t[k]!, plate: `RP-${k.toUpperCase()}-1`, seats: 14 }).returning())[0]!.id;
      const route = (await db.insert(schema.routes).values({ tenantId: t[k]!, name: `RP ${k}`, origin: "Okene", destination: "Lokoja", path: [[6.70, 7.80], [6.90, 8.00]], bufferM: 1500, expectedMinutes: 60 }).returning())[0]!.id;
      trips[k] = (await db.insert(schema.trips).values({ tenantId: t[k]!, vehicleId: veh[k]!, routeId: k === "a" ? routeA : route, code: `SC-RP${k.slice(0, 1).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`, status: "scheduled", scheduledAt: new Date(base), kind: k === "priv" ? "private" : "operator" }).returning())[0]!.id;
      // Depart, then fixes every minute for an hour along the road.
      await db.update(schema.trips).set({ status: "departed", departedAt: new Date(base) }).where(rawSql`id = ${trips[k]}`);
      await db.insert(schema.positions).values(Array.from({ length: 61 }, (_, i) => ({ vehicleId: veh[k]!, tripId: trips[k]!, at: new Date(base + i * MIN), lat: 7.80 + i * 0.003, lon: 6.70 + i * 0.003, speedKph: 60, heading: 45, source: "test" })));
    }
    const gf = (tenantId: string | null, name: string) => db.insert(schema.geofences).values({ tenantId, name, kind: "watch", shape: "circle", ring: [[6.76, 7.86], [6.80, 7.86], [6.80, 7.90]], centerLon: 6.79, centerLat: 7.89, radiusM: 3000, bbox: [6.76, 7.86, 6.82, 7.92], geojson: "{}" }).returning().then((r) => r[0]!.id);
    gfOwn = await gf(t.a!, "RP own zone");
    gfOther = await gf(t.b!, "RP other zone");
    // Both zones existed before the replay window (a revision only covers time from when it was saved).
    await db.execute(rawSql`update geofence_revisions set valid_from = ${new Date(base - HOUR).toISOString()}::timestamptz where geofence_id in (${gfOwn}::uuid, ${gfOther}::uuid)`);
    await db.insert(schema.zoneEvents).values({ zoneType: "geofence", geofenceId: gfOwn, zoneName: "RP own zone", zoneKind: "watch", tenantId: t.a!, vehicleId: veh.a!, tripId: trips.a!, event: "enter", at: new Date(base + 25 * MIN), lat: 7.875, lon: 6.775, outcome: "notified" });
    await db.insert(schema.zoneEvents).values({ zoneType: "geofence", geofenceId: gfOwn, zoneName: "RP own zone", zoneKind: "watch", tenantId: t.a!, vehicleId: veh.a!, tripId: trips.a!, event: "exit", at: new Date(base + 45 * MIN), lat: 7.935, lon: 6.835, outcome: "logged" });
    await db.insert(schema.incidents).values({ tenantId: t.a!, tripId: trips.a!, vehicleId: veh.a!, trigger: "long_stop", severity: "medium", status: "closed", ackDeadline: new Date(base), createdAt: new Date(base + 30 * MIN), ackAt: new Date(base + 32 * MIN), closedAt: new Date(base + 50 * MIN), lat: 7.89, lon: 6.79 });
  });
  const owner = (k: "a" | "b" | "gov") => viewer(userId, [mem("owner_admin", t[k]!)]);
  const sup = () => viewer(userId, [], { isSuperAdmin: true });

  it("triggers keep a trip status timeline, geofence revisions and advisory end times", async () => {
    const ev = await db.execute<{ to_status: string; at: Date }>(rawSql`select to_status, at from trip_events where trip_id = ${trips.a!}::uuid order by at, id`);
    expect(ev.map((e) => e.to_status)).toEqual(["scheduled", "departed"]);
    expect(new Date(ev[1]!.at).getTime()).toBe(base); // stamped with the departure time, not the update time
    const revs = async () => [...await db.execute<{ rev: number; valid_to: Date | null; r: number | null }>(rawSql`select rev, valid_to, (snapshot->>'radius_m')::int as r from geofence_revisions where geofence_id = ${gfOwn}::uuid order by rev`)];
    expect((await revs()).map((r) => r.rev)).toEqual([1]);
    await db.update(schema.geofences).set({ updatedAt: new Date() }).where(rawSql`id = ${gfOwn}::uuid`);
    expect(await revs()).toHaveLength(1); // touching updated_at alone is not a revision
    await db.update(schema.geofences).set({ radiusM: 4000 }).where(rawSql`id = ${gfOwn}::uuid`);
    const r2 = await revs();
    expect(r2.map((r) => [r.rev, r.r])).toEqual([[1, 3000], [2, 4000]]);
    expect(r2[0]!.valid_to).not.toBeNull();
    expect(r2[1]!.valid_to).toBeNull();
    const [adv] = await db.insert(schema.advisories).values({ kind: "flood", title: "RP flood", shapes: { type: "FeatureCollection", features: [] }, centerLon: 6.8, centerLat: 7.9 }).returning();
    await db.update(schema.advisories).set({ active: false }).where(rawSql`id = ${adv!.id}::uuid`);
    const [a2] = await db.execute<{ ended_at: Date | null }>(rawSql`select ended_at from advisories where id = ${adv!.id}::uuid`);
    expect(a2!.ended_at).not.toBeNull();
    await db.update(schema.advisories).set({ active: true }).where(rawSql`id = ${adv!.id}::uuid`);
    const [a3] = await db.execute<{ ended_at: Date | null }>(rawSql`select ended_at from advisories where id = ${adv!.id}::uuid`);
    expect(a3!.ended_at).toBeNull();
    await db.execute(rawSql`delete from advisories where id = ${adv!.id}::uuid`);
  });

  it("replay never shows more than the live map: own trips for operators, private and government trips only in scope", async () => {
    const { replayChunk } = await import("@/lib/replay/server");
    const win = { from: base, to: base + HOUR };
    const own = await replayChunk(owner("a"), win);
    if (!own.ok) throw new Error(own.error);
    const keys = own.chunk.tracks.map((x) => x.tripId);
    expect(keys).toContain(trips.a);
    expect(keys).not.toContain(trips.b);
    expect(keys).not.toContain(trips.priv);
    expect(keys).not.toContain(trips.gov);
    const tr = own.chunk.tracks.find((x) => x.tripId === trips.a)!;
    expect(tr.pts.length).toBeGreaterThan(30);
    expect(tr.status.map((s) => s[1])).toContain("departed");
    expect(own.chunk.zoneEvents.map((e) => e.zone)).toContain("RP own zone");
    expect(own.chunk.incidents.some((i) => i.tripId === trips.a && i.closedAt != null)).toBe(true);
    expect(own.chunk.zones.map((z) => z.id)).toContain(gfOwn);
    expect(own.chunk.zones.map((z) => z.id)).not.toContain(gfOther);
    expect(own.chunk.zones.find((z) => z.id === gfOwn)!.rev).toBe(1); // the revision in force then, not today's edit
    const all = await replayChunk(sup(), win);
    if (!all.ok) throw new Error(all.error);
    expect(all.chunk.tracks.map((x) => x.tripId)).toEqual(expect.arrayContaining([trips.a, trips.b, trips.priv, trips.gov]));
    expect(all.chunk.tracks.find((x) => x.tripId === trips.priv)!.private).toBe(true);
    const gov = await replayChunk(owner("gov"), win);
    if (!gov.ok) throw new Error(gov.error);
    expect(gov.chunk.tracks.map((x) => x.tripId)).toEqual([trips.gov]);
  });

  it("refuses the public, other operators' zones and times outside retention", async () => {
    const { replayChunk, replayAccess } = await import("@/lib/replay/server");
    expect(await replayAccess(null)).toMatchObject({ ok: false, status: 401 });
    expect(await replayChunk(viewer(userId, []), { from: base, to: base + HOUR })).toMatchObject({ ok: false }); // no live scope, no replay
    expect(await replayChunk(owner("a"), { from: base, to: base + HOUR, geofenceId: gfOther })).toMatchObject({ ok: false, status: 404 });
    const z = await replayChunk(owner("a"), { from: base, to: base + HOUR, geofenceId: gfOwn });
    expect(z.ok && z.label).toBe("RP own zone");
    expect(await replayChunk(sup(), { from: now - 400 * 24 * HOUR, to: now - 399 * 24 * HOUR })).toMatchObject({ ok: false, status: 400 });
  });

  it("Query area at a past moment shows where vehicles were then", async () => {
    const { queryAreaAt } = await import("@/lib/replay/query");
    const { normalizeArea } = await import("@/lib/area/geometry");
    const n = normalizeArea({ kind: "circle", center: [6.79, 7.89], radiusM: 2500 });
    if (!n.ok) throw new Error(n.error);
    const at = await queryAreaAt(owner("a"), n.area, base + 30 * MIN); // fix 30: 7.89, 6.79 (inside)
    expect(at.asOf).toBe(new Date(base + 30 * MIN).toISOString());
    expect(at.sections.find((s) => s.id === "vehicles")!.items.map((i) => i.id)).toEqual([trips.a]);
    expect(at.sections.find((s) => s.id === "incidents")!.total).toBe(1);
    const later = await queryAreaAt(owner("a"), n.area, base + 58 * MIN); // well past the area
    expect(later.sections.find((s) => s.id === "vehicles")!.total).toBe(0);
    expect(later.sections.find((s) => s.id === "incidents")!.total).toBe(0);
    expect(later.summary).toMatch(/Replay moment/);
  });

  it("zone_activity counts zone events, incidents and vehicles in the window, within scope", async () => {
    const { zoneActivity } = await import("@/lib/replay/zoneActivity");
    const iso = (ms: number) => new Date(ms + HOUR).toISOString();
    const args = { zone: "RP own zone", date: iso(base).slice(0, 10), from: iso(base).slice(11, 16), to: iso(base + HOUR).slice(11, 16) };
    const r = await zoneActivity(owner("a"), args);
    expect(r.kind).toBe("metric");
    expect(r.summary).toMatch(/2 zone events \(1 entered, 1 left/);
    expect(r.summary).toMatch(/1 incident raised inside/);
    expect(r.summary).toMatch(/1 vehicle recorded inside/);
    expect(r.rows.length).toBe(3);
    expect(r.link?.href).toContain(`zone=${gfOwn}`);
    const other = await zoneActivity(owner("b"), args);
    expect(other.kind).toBe("error"); // RP own zone belongs to operator a
    expect((await zoneActivity(owner("a"), { ...args, zone: "Nowhere at all" })).summary).toMatch(/can't find a zone/);
  });
});
