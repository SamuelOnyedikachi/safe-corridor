import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import {
  DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, clampSize, fitPage, pageCount, pageRange, pageSlice, pageWindow, parsePage, resolvePaging,
} from "@/lib/paging";
import { pagingFor, savedPageSize } from "@/lib/paging.server";
import { getPrefs, savePrefs } from "@/lib/prefs";
import { parsePrefs } from "@/lib/theme";
import { cleanFilters, drillHref } from "@/lib/drill";
import { runDrill } from "@/lib/drillQueries";
import { periodOf, tripReport, alarmReport, reportScope } from "@/lib/reports";
import { lagosDate } from "@/lib/schedules";

const viewer = (over: Partial<Viewer>): Viewer => ({ user: { id: "u", prefs: {} }, isSuperAdmin: false, memberships: [], ...over } as unknown as Viewer);
const mem = (role: string, tenantId: string) => ({ role, tenantId, tenantName: "x", tenantType: "company" }) as Viewer["memberships"][number];
const P = (page = 1, size = 25) => ({ page, size, offset: (page - 1) * size });

describe("pagination helper", () => {
  it("defaults to 25 and clamps custom sizes to 1–500", () => {
    expect(resolvePaging({}).size).toBe(DEFAULT_PAGE_SIZE);
    expect(clampSize("10")).toBe(10);
    expect(clampSize("37")).toBe(37);
    expect(clampSize("0")).toBe(1);
    expect(clampSize("9999")).toBe(MAX_PAGE_SIZE);
    expect(clampSize("abc")).toBe(25);
    expect(clampSize("", 50)).toBe(50);
    expect(clampSize(undefined)).toBe(25);
  });
  it("uses the URL size first, then the remembered size", () => {
    expect(resolvePaging({ size: "100" }, 10).size).toBe(100);
    expect(resolvePaging({}, 50).size).toBe(50);
    expect(resolvePaging({ size: "junk" }, 50).size).toBe(50);
    expect(resolvePaging({ page: "3", size: "10" })).toEqual({ page: 3, size: 10, offset: 20 });
    expect(parsePage("-4")).toBe(1);
    expect(parsePage("2.9")).toBe(2);
    expect(parsePage("x")).toBe(1);
  });
  it("slices, ranges and falls back to the last page when past the end", () => {
    const items = Array.from({ length: 132 }, (_, i) => i + 1);
    expect(pageSlice(items, P(1, 25))).toHaveLength(25);
    expect(pageSlice(items, P(6, 25))).toEqual([126, 127, 128, 129, 130, 131, 132]);
    expect(pageSlice(items, P(99, 25))[0]).toBe(126);
    expect(pageCount(132, 25)).toBe(6);
    expect(pageCount(0, 25)).toBe(1);
    expect(fitPage(P(99, 25), 132).page).toBe(6);
    expect(pageRange(P(2, 25), 132)).toEqual({ from: 26, to: 50, total: 132 });
    expect(pageRange(P(1, 25), 0)).toEqual({ from: 0, to: 0, total: 0 });
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(10, 20)).toEqual([1, "…", 9, 10, 11, "…", 20]);
  });
});

describe("page size preference", () => {
  it("only accepts whole numbers from 1 to 500", () => {
    expect(parsePrefs({ pageSize: 50 }).pageSize).toBe(50);
    expect(parsePrefs({ pageSize: 0 }).pageSize).toBeUndefined();
    expect(parsePrefs({ pageSize: 501 }).pageSize).toBeUndefined();
    expect(parsePrefs({ pageSize: 2.5 }).pageSize).toBeUndefined();
    expect(parsePrefs({ pageSize: "x" }).pageSize).toBeUndefined();
  });
  it("is remembered from the signed-in user's prefs on the server", async () => {
    const v = viewer({ user: { id: "u", prefs: { pageSize: 50 } } as never });
    expect(await savedPageSize(v)).toBe(50);
    expect((await pagingFor(v, {})).size).toBe(50);
    expect((await pagingFor(v, { size: "10" })).size).toBe(10);
    expect((await pagingFor(v, { size: "10", second_page: "3", page: "2" }, "second")).page).toBe(3);
  });
});

describe("drill-down filters (pure)", () => {
  it("keeps known filters with valid values and drops the rest", () => {
    const op = "11111111-1111-4111-8111-111111111111";
    const f = cleanFilters("trips", { status: "departed,arrived,bogus", from: "2026-12-01", to: "nope", operator: op, evil: "1; drop table", route: "not-a-uuid" });
    expect(f.status).toBe("departed,arrived");
    expect(f.from).toBe("2026-12-01");
    expect(f.to).toBeUndefined();
    expect(f.operator).toBe(op);
    expect(f.evil).toBeUndefined();
    expect(f.route).toBeUndefined();
    expect(cleanFilters("vehicles", { expired: "insurance", fleet: "retired-ish" })).toEqual({ expired: "insurance" });
    expect(cleanFilters("trips", new URLSearchParams("status=boarding"))).toEqual({ status: "boarding" });
  });
  it("builds a link that round-trips through the filter whitelist", () => {
    const href = drillHref("incidents", { status: "open,acknowledged", from: "2026-12-04", escalated: true, trigger: null });
    expect(href.startsWith("/drill/incidents?")).toBe(true);
    const q = new URLSearchParams(href.split("?")[1]);
    expect(cleanFilters("incidents", q)).toEqual({ status: "open,acknowledged", from: "2026-12-04", escalated: "1" });
    expect(drillHref("parks")).toBe("/drill/parks");
  });
});

describe("drill-down against the database", () => {
  let tA = "", tB = "", userId = "";
  let adminA: Viewer, adminB: Viewer, dispatcher: Viewer, central: Viewer;
  const today = lagosDate(new Date());
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, otp_codes restart identity cascade`);
    const [a] = await db.insert(schema.tenants).values({ name: "DD Alpha", slug: "dd-alpha", type: "company" }).returning();
    const [b] = await db.insert(schema.tenants).values({ name: "DD Bravo", slug: "dd-bravo", type: "company" }).returning();
    tA = a.id; tB = b.id;
    const [u] = await db.insert(schema.users).values({ username: "ddprefs", displayName: "DD", passwordHash: "x" }).returning();
    userId = u.id;
    const path: [number, number][] = [[7, 8], [7, 9]];
    const mk = async (tenantId: string, plate: string, statuses: ("departed" | "boarding" | "scheduled" | "cancelled")[]) => {
      const [r] = await db.insert(schema.routes).values({ tenantId, name: `${plate} route`, origin: "A", destination: "B", path, expectedMinutes: 100, bufferM: 1000 }).returning();
      const [veh] = await db.insert(schema.vehicles).values({ tenantId, plate, seats: 14 }).returning();
      let i = 0;
      for (const status of statuses) {
        const at = new Date(Date.now() - (i++) * 60_000);
        await db.insert(schema.trips).values({ tenantId, routeId: r.id, vehicleId: veh.id, code: `${plate}-${i}`, status, scheduledAt: at, departedAt: status === "departed" ? at : null, fareKobo: 100000 });
      }
      return { route: r.id, vehicle: veh.id };
    };
    const a1 = await mk(tA, "DDA-1", ["departed", "departed", "boarding", "cancelled"]);
    const inc = (tenantId: string, vehicleId: string, status: "open" | "false_alarm" | "confirmed", escalationLevel = 0) =>
      db.insert(schema.incidents).values({ tenantId, vehicleId, trigger: "panic", severity: "high", status, escalationLevel, ackDeadline: new Date(Date.now() + 60_000) });
    await inc(tA, a1.vehicle, "open"); await inc(tA, a1.vehicle, "false_alarm"); await inc(tA, a1.vehicle, "confirmed", 1);
    await mk(tB, "DDB-1", ["departed", "scheduled", "scheduled"]);
    adminA = viewer({ user: { id: "a", prefs: {} } as never, memberships: [mem("owner_admin", tA)] });
    adminB = viewer({ user: { id: "b", prefs: {} } as never, memberships: [mem("owner_admin", tB)] });
    dispatcher = viewer({ memberships: [mem("driver", tA)] });
    central = viewer({ isSuperAdmin: true });
  });
  afterAll(async () => { await sql.end(); });

  it("saves the page size on the user and reads it back", async () => {
    expect((await getPrefs(userId)).pageSize).toBeUndefined();
    expect((await savePrefs(userId, { pageSize: 100 })).pageSize).toBe(100);
    expect((await getPrefs(userId)).pageSize).toBe(100);
    await savePrefs(userId, { pageSize: 0 });
    expect((await getPrefs(userId)).pageSize).toBe(100);
    await savePrefs(userId, { sound: true });
    expect((await getPrefs(userId)).pageSize).toBe(100);
  });

  it("drill totals equal the report figures they came from", async () => {
    const p = periodOf(today, today);
    const rep = await tripReport(reportScope(central), p);
    const all = await runDrill(central, "trips", { from: today, to: today }, P());
    expect(all?.total).toBe(rep.trips);
    expect((await runDrill(central, "trips", { from: today, to: today, status: "cancelled" }, P()))?.total).toBe(rep.cancelled);
    expect((await runDrill(central, "trips", { from: today, to: today, departed: "1" }, P()))?.total).toBe(rep.departed);
    expect(rep.trips).toBeGreaterThanOrEqual(7);
    const al = await alarmReport(null, p);
    expect(al.alarms).toBe(3);
    expect((await runDrill(central, "incidents", { from: today, to: today }, P()))?.total).toBe(al.alarms);
    expect((await runDrill(central, "incidents", { from: today, to: today, status: "false_alarm" }, P()))?.total).toBe(al.falseAlarms);
    expect((await runDrill(central, "incidents", { from: today, to: today, escalated: "1" }, P()))?.total).toBe(al.escalated);
  });

  it("an operator admin only drills into their own organisation", async () => {
    const mine = await runDrill(adminA, "trips", { from: today, to: today }, P());
    expect(mine?.total).toBe(4);
    const mineRep = await tripReport(reportScope(adminA), periodOf(today, today));
    expect(mine?.total).toBe(mineRep.trips);
    const theirs = await runDrill(adminA, "trips", { from: today, to: today, operator: tB }, P());
    expect(theirs === null || theirs.total === 0).toBe(true);
    for (const row of mine!.rows) expect(row.cells.map((c) => c.text).join(" ")).not.toContain("DDB-1");
    expect((await runDrill(adminA, "incidents", { from: today, to: today }, P()))?.total).toBe(3);
    const bi = await runDrill(adminB, "incidents", { from: today, to: today }, P());
    expect(bi === null || bi.total === 0).toBe(true);
    const b = await runDrill(adminB, "trips", { from: today, to: today }, P());
    expect(b?.total).toBe(3);
    const fleetA = await runDrill(adminA, "vehicles", {}, P());
    expect(fleetA?.total).toBe(1);
    expect((await runDrill(adminA, "vehicles", { operator: tB }, P()))?.total ?? 0).toBe(0);
  });

  it("paginates by the requested size and reports the full total", async () => {
    const r = await runDrill(central, "trips", { from: today, to: today }, P(1, 3));
    expect(r?.rows).toHaveLength(3);
    expect(r!.total).toBeGreaterThan(3);
    const last = await runDrill(central, "trips", { from: today, to: today }, P(99, 3));
    expect(last!.rows.length).toBeGreaterThan(0);
  });

  it("refuses fleet lists to roles that are not operator admins", async () => {
    for (const k of ["vehicles", "drivers", "compliance", "fares"] as const) expect(await runDrill(dispatcher, k, {}, P())).toBeNull();
  });
});
