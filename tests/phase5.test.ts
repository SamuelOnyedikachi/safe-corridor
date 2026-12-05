import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { nairaToKobo, parseFareNaira, formatNaira, parsePaymentMethod } from "@/lib/money";
import { normalizeState, zoneFromState, parseZone } from "@/lib/zones";
import { isExpired, vehicleFlags, driverFlags, departureBlock } from "@/lib/compliance";
import { parseCsv, canonicalHeader } from "@/lib/import/parse";
import { runImport } from "@/lib/import";
import { homeFor, canSeeDashboard } from "@/lib/permissions";
import { maskNin, maskName } from "@/lib/directory";
import { raiseManual, runOverdue, verifyChain } from "@/lib/incidents";
import type { Viewer } from "@/lib/auth";
import type { TenantSettings } from "@/db/schema";

const viewer = (over: Partial<Viewer> & { memberships?: Viewer["memberships"]; isSuperAdmin?: boolean }): Viewer =>
  ({ user: { id: "u" }, isSuperAdmin: false, memberships: [], ...over } as unknown as Viewer);

describe("money (naira forms, kobo storage)", () => {
  it("converts naira including Hercules-style whole naira fares", () => {
    expect(nairaToKobo(45000)).toBe(4_500_000);
    expect(parseFareNaira("45,000")).toBe(4_500_000);
    expect(nairaToKobo("₦19,500.50")).toBe(1_950_050);
    expect(nairaToKobo("")).toBeNull();
    expect(nairaToKobo("nope")).toBeNull();
    expect(nairaToKobo(-1)).toBeNull();
  });
  it("formats for the UI and accepts payment methods", () => {
    expect(formatNaira(4_500_000)).toBe("₦45,000");
    expect(formatNaira(null)).toBe("—");
    expect(parsePaymentMethod("Cash")).toBe("cash");
    expect(parsePaymentMethod("wallet")).toBeNull();
  });
});

describe("zones", () => {
  it("normalises states and maps them to geopolitical zones", () => {
    expect(normalizeState("fct")).toBe("FCT");
    expect(normalizeState("abuja")).toBe("FCT");
    expect(normalizeState("lagos")).toBe("Lagos");
    expect(zoneFromState("Lagos")).toBe("SW");
    expect(zoneFromState("Kogi")).toBe("NC");
    expect(zoneFromState("Anambra")).toBe("SE");
    expect(parseZone("south west")).toBe("SW");
    expect(parseZone("SW")).toBe("SW");
    expect(parseZone("", "Rivers")).toBe("SS");
    expect(parseZone("")).toBeNull();
  });
});

describe("compliance flags and departure block", () => {
  const today = "2026-12-03";
  const veh = { plate: "ABC-123-XY", insuranceExpires: "2026-12-31", roadworthinessExpires: "2026-12-31", fleetStatus: "active", active: true };
  it("treats a missing date as unknown, not expired", () => {
    expect(isExpired(null, today)).toBe(false);
    expect(isExpired("", today)).toBe(false);
    expect(isExpired("2026-12-02", today)).toBe(true);
    expect(isExpired("2026-12-03", today)).toBe(false);
    expect(vehicleFlags({ ...veh, insuranceExpires: null }, today)).toEqual([]);
  });
  it("flags expired papers, unverified NIN, and maintenance", () => {
    expect(vehicleFlags({ ...veh, insuranceExpires: "2026-01-01" }, today)).toEqual(["expired insurance"]);
    expect(vehicleFlags({ ...veh, fleetStatus: "maintenance" }, today)).toEqual(["in maintenance"]);
    expect(driverFlags({ ninVerified: false, licenseExpires: "2025-01-01" }, today)).toEqual(["expired licence", "unverified NIN"]);
    expect(driverFlags({ ninVerified: true, licenseExpires: "2027-01-01" }, today)).toEqual([]);
  });
  it("only blocks departure for expired docs when the operator has turned the rule on", () => {
    const on = { blockExpiredDocs: true } as TenantSettings;
    const off = { blockExpiredDocs: false } as TenantSettings;
    expect(departureBlock(off, { ...veh, insuranceExpires: "2026-01-01" }, { ninVerified: true }, today)).toBeNull();
    expect(departureBlock(on, { ...veh, insuranceExpires: "2026-01-01" }, { ninVerified: true }, today)).toMatch(/expired insurance/);
    expect(departureBlock(on, veh, { ninVerified: false }, today)).toBeNull(); // unverified NIN is a flag, not a departure block
    expect(departureBlock(on, { ...veh, fleetStatus: "maintenance" }, null, today)).toMatch(/maintenance/);
    expect(departureBlock(on, veh, { name: "Ada", licenseExpires: "2020-01-01", ninVerified: true }, today)).toMatch(/expired licence/);
  });
});

describe("CSV parse and header aliases", () => {
  it("maps Hercules headers onto canonical fields", () => {
    expect(canonicalHeader("stateName")).toBe("state");
    expect(canonicalHeader("operatorName")).toBe("operator");
    expect(canonicalHeader("makeModel")).toBe("model");
    expect(canonicalHeader("insuranceExpiry")).toBe("insuranceExpires");
    expect(canonicalHeader("originPark")).toBe("origin");
    expect(canonicalHeader("lng")).toBe("lon");
  });
  it("parses quoted CSV and keeps blank cells empty", () => {
    const { headers, rows } = parseCsv('name,stateName,notes\n"Old Market Park","Kogi","For Passengers to eat"\nEmpty,Lagos,\n');
    expect(headers).toEqual(["name", "state", "notes"]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ name: "Old Market Park", state: "Kogi", notes: "For Passengers to eat" });
    expect(rows[1]!.notes).toBe("");
  });
});

describe("landing pages, masks and directory labels", () => {
  it("sends admins to the dashboard and control operators to /control", () => {
    expect(homeFor(viewer({ isSuperAdmin: true }))).toBe("/dashboard");
    expect(homeFor(viewer({ memberships: [{ role: "central_operator" }] as never }))).toBe("/dashboard");
    expect(homeFor(viewer({ memberships: [{ role: "owner_admin" }] as never }))).toBe("/dashboard");
    expect(homeFor(viewer({ memberships: [{ role: "control_operator" }] as never }))).toBe("/control");
    expect(homeFor(viewer({ memberships: [{ role: "agency_officer" }] as never }))).toBe("/app/agency");
    expect(homeFor(viewer({ memberships: [{ role: "park_clerk" }] as never }))).toBe("/park");
    expect(homeFor(viewer({ memberships: [{ role: "driver" }] as never }))).toBe("/app/driver");
    expect(canSeeDashboard(viewer({ memberships: [{ role: "control_operator" }] as never }))).toBe(false);
    expect(canSeeDashboard(viewer({ memberships: [{ role: "owner_admin" }] as never }))).toBe(true);
  });
  it("masks NIN and surnames", () => {
    expect(maskNin("12345678901")).toBe("123••••••01");
    expect(maskNin("")).toBe("—");
    expect(maskName("Ada Obi")).toBe("Ada O.");
  });
});

describe("import, overdue rule and manual incidents in the database", () => {
  let tenantId = "", vehicleId = "", tripId = "", userId = "", routeId = "";
  const ctx = () => ({ actorUserId: userId, tenantIds: null as string[] | null, dryRun: false });

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, otp_codes restart identity cascade`);
    const [u] = await db.insert(schema.users).values({ username: "p5admin", displayName: "Phase 5 Admin", passwordHash: "x" }).returning();
    userId = u.id;
  });
  afterAll(async () => { await sql.end(); });

  it("dry-runs then commits an operator, park, vehicle, route and stop, and is idempotent", async () => {
    const opRows = [{ name: "Phase5 Lines", cacNumber: "RC-P5", frscPermit: "", phone: "", email: "", status: "active" }];
    const dryOp = await runImport("operators", opRows, { ...ctx(), dryRun: true });
    expect(dryOp.created).toBe(1);
    expect(dryOp.errors).toBe(0);
    expect((await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "phase5-lines"))).length).toBe(0);

    const committed = await runImport("operators", opRows, { ...ctx(), dryRun: false });
    expect(committed.created).toBe(1);
    const [op] = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "phase5-lines"));
    expect(op?.name).toBe("Phase5 Lines");
    expect(op?.phone).toBeNull(); // blank in the file is left blank
    tenantId = op!.id;

    const again = await runImport("operators", opRows, { ...ctx(), dryRun: false });
    expect(again.updated).toBe(1);
    expect(again.created).toBe(0);

    const parkRows = [{ name: "Garrison Park", state: "Rivers", lga: "", address: "", zone: "SS", lat: "4.8156", lon: "7.0498", managingUnion: "NURTW", status: "active" }];
    const destRows = [{ name: "Utako Motor Park", state: "FCT", lga: "", address: "", zone: "", lat: "9.0579", lon: "7.4951", managingUnion: "RTEAN", status: "active" }];
    const parks = await runImport("parks", [...parkRows, ...destRows], { ...ctx(), dryRun: false });
    expect(parks.created).toBe(2);
    const [garrison] = await db.select().from(schema.parks).where(eq(schema.parks.name, "Garrison Park"));
    expect(garrison.tenantId).toBeNull();
    expect(garrison.zone).toBe("SS");
    expect(garrison.lga).toBeNull();
    expect(garrison.address).toBeNull();
    const parksAgain = await runImport("parks", parkRows, { ...ctx(), dryRun: false });
    expect(parksAgain.updated).toBe(1);
    expect((await db.select().from(schema.parks).where(eq(schema.parks.name, "Garrison Park"))).length).toBe(1);

    const vehRows = [{ operator: "Phase5 Lines", plate: "P5-100-AA", model: "Coaster", seats: "18", color: "White", year: "2020", chassis: "", insuranceExpires: "2026-12-31", roadworthinessExpires: "2026-12-31", status: "active" }];
    const veh = await runImport("vehicles", vehRows, { ...ctx(), dryRun: false });
    expect(veh.created).toBe(1);
    const [v] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.plate, "P5-100-AA"));
    expect(v.insuranceExpires).toBe("2026-12-31");
    expect(v.chassis).toBeNull();
    vehicleId = v.id;

    const routeRows = [{ operator: "Phase5 Lines", origin: "Garrison Park", destination: "Utako Motor Park", expectedMinutes: "480", fareNaira: "45000", status: "active" }];
    const routes = await runImport("routes", routeRows, { ...ctx(), dryRun: false });
    expect(routes.created).toBe(1);
    const [r] = await db.select().from(schema.routes).where(eq(schema.routes.tenantId, tenantId));
    expect(r.fareKobo).toBe(4_500_000);
    expect(r.origin).toBe("Garrison Park");
    routeId = r.id;

    const stopRows = [{ operator: "Phase5 Lines", routeOrigin: "Garrison Park", routeDestination: "Utako Motor Park", name: "Old Market Park (Lokoja)", sequence: "1", notes: "For Passengers to eat" }];
    // The stop park may not exist yet — create a platform park for it first
    await runImport("parks", [{ name: "Old Market Park (Lokoja)", state: "Kogi", lat: "7.8023", lon: "6.7430", status: "active" }], { ...ctx(), dryRun: false });
    const stops = await runImport("route_stops", stopRows, { ...ctx(), dryRun: false });
    expect(stops.errors).toBe(0);
    expect(stops.created).toBe(1);
    const [st] = await db.select().from(schema.routeStops);
    expect(st.sequence).toBe(1);
    expect(st.notes).toBe("For Passengers to eat");
    expect(st.fareFromOriginKobo).toBeNull();
  });

  it("rejects passwords in a staff CSV and issues a temp password only on commit", async () => {
    const bad = await runImport("staff", [{ displayName: "Ada Clerk", username: "ada.clerk", phone: "08030000001", operator: "Phase5 Lines", role: "park_clerk", password: "secret" }], { ...ctx(), dryRun: true });
    expect(bad.errors).toBe(1);
    expect(bad.preview[0]!.message).toMatch(/password/i);
    expect(bad.temps).toEqual([]);

    const dry = await runImport("staff", [{ displayName: "Ada Clerk", username: "ada.clerk", phone: "08030000001", operator: "Phase5 Lines", role: "park_clerk" }], { ...ctx(), dryRun: true });
    expect(dry.created).toBe(1);
    expect(dry.temps).toEqual([]);
    const commit = await runImport("staff", [{ displayName: "Ada Clerk", username: "ada.clerk", phone: "08030000001", operator: "Phase5 Lines", role: "park_clerk" }], { ...ctx(), dryRun: false });
    expect(commit.created).toBe(1);
    expect(commit.temps?.[0]?.username).toBe("ada.clerk");
    expect(commit.temps?.[0]?.password).toBeTruthy();
  });

  it("rejects PIN columns in a driver CSV and leaves a missing phone blank", async () => {
    const pin = await runImport("drivers", [{ operator: "Phase5 Lines", firstName: "Emeka", lastName: "Okafor", cancelPin: "1234" }], { ...ctx(), dryRun: true });
    expect(pin.errors).toBe(1);
    const ok = await runImport("drivers", [{ operator: "Phase5 Lines", firstName: "Emeka", lastName: "Okafor", licenseNo: "FRN-1", status: "active" }], { ...ctx(), dryRun: false });
    expect(ok.created).toBe(1);
    expect(ok.temps?.[0]?.username).toMatch(/emeka/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.username, ok.temps![0]!.username));
    expect(u.phone).toBeNull();
    const [d] = await db.select().from(schema.drivers).where(eq(schema.drivers.userId, u.id));
    expect(d.ninVerified).toBe(false);
    expect(d.licenseExpires).toBeNull();
  });

  it("raises a manual incident on the same hash-chained path, and flags a trip that is overdue", async () => {
    const [trip] = await db.insert(schema.trips).values({
      tenantId, vehicleId, routeId, code: "SC-P5-1", status: "departed",
      scheduledAt: new Date(Date.now() - 10 * 3_600_000),
      departedAt: new Date(Date.now() - 10 * 3_600_000),
    }).returning();
    tripId = trip.id;
    const r = await raiseManual({ tripId, trigger: "accident", reportedBy: "park_agent", description: "Minor collision at the gate", actorUserId: userId });
    expect(r.created).toBe(true);
    expect(r.incident.trigger).toBe("accident");
    const [row] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, r.incident.id));
    expect(row.reportedBy).toBe("park_agent");
    expect(row.description).toMatch(/collision/);
    expect(await verifyChain(r.incident.id)).toBe(true);

    // expectedMinutes on the Garrison→Utako route is 480; 150% of that is 12 hours, so 10 hours is not overdue yet
    expect(await runOverdue(new Date())).toBe(0);
    // Fast-forward: treat now as well past the threshold
    expect(await runOverdue(new Date(Date.now() + 20 * 3_600_000))).toBe(1);
    const overdue = await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, tripId));
    expect(overdue.some((i) => i.trigger === "overdue")).toBe(true);
    // Idempotent: a second pass does not open another overdue incident
    expect(await runOverdue(new Date(Date.now() + 20 * 3_600_000))).toBe(0);
  });
});
