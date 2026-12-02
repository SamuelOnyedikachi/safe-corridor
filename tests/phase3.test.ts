import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { addDays, clearUnstartedTrips, departuresFor, describeDays, generateScheduledTrips, isoWeekday, lagosDate, lagosDateTime, normDays, runsOn } from "@/lib/schedules";
import { alarmReport, csvCell, periodOf, reportScope, toCsv, tripReport, tripsCsv, alarmsCsv } from "@/lib/reports";
import type { Viewer } from "@/lib/auth";

describe("schedule dates (Africa/Lagos, UTC+1)", () => {
  it("computes local dates, weekdays and departure instants", () => {
    expect(lagosDate(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-02"); // 00:30 WAT next day
    expect(isoWeekday("2026-12-07")).toBe(1); // Monday
    expect(isoWeekday("2026-12-06")).toBe(7); // Sunday
    expect(lagosDateTime("2026-12-02", "06:30").toISOString()).toBe("2026-12-02T05:30:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("parses days and validity", () => {
    expect(normDays(["3", "1", "1", "9"])).toBe("13");
    expect(describeDays("123456")).toBe("Mon–Sat"); expect(describeDays("135")).toBe("Mon, Wed, Fri");
    const s = { days: "12345", validFrom: "2026-12-01", validTo: "2026-12-31", active: true, departTime: "06:30" };
    expect(runsOn(s, "2026-12-07")).toBe(true); expect(runsOn(s, "2026-12-06")).toBe(false);
    expect(runsOn(s, "2027-01-04")).toBe(false); expect(runsOn({ ...s, active: false }, "2026-12-07")).toBe(false);
  });
});

describe("report periods and CSV safety", () => {
  it("builds whole-day periods and caps them", () => {
    const p = periodOf("2026-11-01", "2026-11-30");
    expect(p.days).toBe(30); expect(p.start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(periodOf("2026-11-30", "2026-11-01").from).toBe("2026-11-01"); // swapped
    expect(periodOf("2020-01-01", "2026-11-30").days).toBe(366);
    expect(periodOf("junk", null, new Date("2026-12-02T10:00:00Z")).to).toBe("2026-12-02");
  });
  it("neutralises spreadsheet formulas and quotes properly", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+234803")).toBe("'+234803"); expect(csvCell("-5")).toBe("-5"); expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("a,b")).toBe('"a,b"'); expect(csvCell(null)).toBe("");
    expect(toCsv(["a"], [["x"]]).startsWith("\uFEFFa\r\nx")).toBe(true);
  });
  it("scopes reports by role", () => {
    const base = { user: { id: "u" }, isSuperAdmin: false } as unknown as Viewer;
    expect(reportScope({ ...base, isSuperAdmin: true, memberships: [] } as Viewer)).toBeNull();
    expect(reportScope({ ...base, memberships: [{ tenantId: "c", role: "central_operator" }] } as unknown as Viewer)).toBeNull();
    expect(reportScope({ ...base, memberships: [{ tenantId: "t1", role: "owner_admin" }, { tenantId: "t2", role: "park_clerk" }] } as unknown as Viewer)).toEqual(["t1"]);
  });
});

describe("schedules, departures and reports in the database", () => {
  let tenantId = "", otherId = "", routeId = "", vehicleId = "", scheduleId = "";
  const now = new Date("2026-12-07T08:00:00Z"); // Monday 09:00 WAT
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log restart identity cascade`);
    const [t] = await db.insert(schema.tenants).values({ name: "Sched Motors", slug: "sched", type: "company" }).returning();
    const [o] = await db.insert(schema.tenants).values({ name: "Other Lines", slug: "other", type: "company" }).returning();
    const [r] = await db.insert(schema.routes).values({ tenantId: t.id, name: "Lagos → Ibadan", origin: "Lagos", destination: "Ibadan", path: [[3.38, 6.52], [3.9, 7.38]], expectedMinutes: 150 }).returning();
    const [v] = await db.insert(schema.vehicles).values({ tenantId: t.id, plate: "SCH-1", seats: 14 }).returning();
    tenantId = t.id; otherId = o.id; routeId = r.id; vehicleId = v.id;
    const [s] = await db.insert(schema.schedules).values({ tenantId, routeId, vehicleId, departTime: "06:30", days: "12345", validFrom: "2026-12-01" }).returning();
    await db.insert(schema.schedules).values({ tenantId, routeId, vehicleId, departTime: "14:00", days: "1234567", validFrom: "2026-12-01" });
    scheduleId = s.id;
  });
  afterAll(async () => { await sql.end(); });

  it("creates trips for today and tomorrow once, skipping departures already gone", async () => {
    const first = await generateScheduledTrips(now, 1);
    // Mon 06:30 has gone (more than an hour ago); Mon 14:00, Tue 06:30, Tue 14:00 are created.
    expect(first).toBe(3);
    expect(await generateScheduledTrips(now, 1)).toBe(0); // idempotent
    const trips = await db.select().from(schema.trips).where(eq(schema.trips.tenantId, tenantId));
    expect(trips.map((t) => `${t.serviceDate} ${lagosDate(t.scheduledAt)}`).sort()).toEqual(["2026-12-07 2026-12-07", "2026-12-08 2026-12-08", "2026-12-08 2026-12-08"]);
  });
  it("does not schedule for suspended operators or retired vehicles", async () => {
    await db.update(schema.vehicles).set({ active: false }).where(eq(schema.vehicles.id, vehicleId));
    expect(await generateScheduledTrips(new Date(now.getTime() + 2 * 86_400_000), 0)).toBe(0);
    await db.update(schema.vehicles).set({ active: true }).where(eq(schema.vehicles.id, vehicleId));
  });
  it("clears only unstarted trips without passengers when a schedule changes", async () => {
    const [t] = await db.select().from(schema.trips).where(eq(schema.trips.scheduleId, scheduleId));
    await db.insert(schema.passengers).values({ tripId: t.id, seatNo: 1, nameEnc: "x", nokNameEnc: "x", nokPhoneEnc: "x" });
    expect(await clearUnstartedTrips(scheduleId, now)).toBe(0);
    await db.delete(schema.passengers).where(eq(schema.passengers.tripId, t.id));
    expect(await clearUnstartedTrips(scheduleId, now)).toBe(1);
  });
  it("shows today's departures in scope only, ordered by expected time", async () => {
    const mine = await departuresFor([tenantId], now);
    expect(mine.length).toBe(1); expect(mine[0].plate).toBe("SCH-1");
    expect(await departuresFor([otherId], now)).toHaveLength(0);
    expect((await departuresFor(null, now)).length).toBe(1);
  });
  it("reports trips and alarms with on-time, ack and false-alarm figures, and exports no passenger data", async () => {
    const at = lagosDateTime("2026-12-03", "07:00");
    const [a] = await db.insert(schema.trips).values({ tenantId, routeId, vehicleId, code: "SC-RPT01", status: "arrived", scheduledAt: at, departedAt: new Date(at.getTime() + 5 * 60_000), arrivedAt: new Date(at.getTime() + 3 * 3_600_000) }).returning();
    await db.insert(schema.trips).values({ tenantId, routeId, vehicleId, code: "SC-RPT02", status: "arrived", scheduledAt: at, departedAt: new Date(at.getTime() + 45 * 60_000) });
    await db.insert(schema.trips).values({ tenantId, routeId, vehicleId, code: "SC-RPT03", status: "cancelled", scheduledAt: at, cancelReason: "=cmd|calc" });
    await db.insert(schema.passengers).values({ tripId: a.id, seatNo: 2, nameEnc: "SECRET-NAME", nokNameEnc: "x", nokPhoneEnc: "x", boardingStatus: "boarded" });
    const created = new Date(at.getTime() + 60 * 60_000);
    await db.insert(schema.incidents).values([
      { tenantId, vehicleId, tripId: a.id, trigger: "deviation", severity: "medium", status: "false_alarm", owningRoom: "central", ackDeadline: new Date(created.getTime() + 120_000), ackAt: new Date(created.getTime() + 60_000), createdAt: created, lat: 7.38, lon: 3.9 },
      { tenantId, vehicleId, tripId: a.id, trigger: "panic", severity: "high", status: "confirmed", owningRoom: "central", ackDeadline: new Date(created.getTime() + 120_000), ackAt: new Date(created.getTime() + 180_000), createdAt: created, lat: 7.38, lon: 3.9 },
    ]);
    const p = periodOf("2026-12-03", "2026-12-03");
    const tr = await tripReport([tenantId], p);
    expect(tr).toMatchObject({ trips: 3, departed: 2, onTime: 1, cancelled: 1, passengers: 1 });
    expect(tr.avgDelayMin).toBeCloseTo(25, 0);
    const al = await alarmReport([tenantId], p);
    expect(al).toMatchObject({ alarms: 2, falseAlarms: 1, ackMissed: 1 });
    expect(al.falseAlarmRate).toBe(0.5); expect(al.ackP50).toBe(120);
    expect(al.hotspots[0].n).toBe(2);
    expect((await tripReport([otherId], p)).trips).toBe(0);
    const csv = await tripsCsv([tenantId], p) + await alarmsCsv([tenantId], p);
    expect(csv).toContain("SC-RPT01"); expect(csv).not.toContain("SECRET-NAME"); expect(csv).not.toMatch(/7\.38|3\.9\b/);
    expect(csv).toContain("'=cmd|calc");
  });
});

describe("report chart days", async () => {
  const { fillDays } = await import("@/lib/reports");
  it("fills missing days with zeros across month ends", () => {
    const out = fillDays([{ day: "2026-11-30", trips: 4, cancelled: 1 }], "2026-11-29", "2026-12-01");
    expect(out.map((d) => d.day)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(out.map((d) => d.trips)).toEqual([0, 4, 0]);
  });
});
