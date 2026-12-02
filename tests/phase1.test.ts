import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { envDefaults, mergeSettings, intOr, getSettings, saveSettings, invalidateSettings } from "@/lib/settings";
import { nextEscalation, settingsOf } from "@/lib/rules";
import { canAssignRole, canManageUser } from "@/lib/permissions";
import { passwordProblem, tempPassword, viewerFor, type Viewer } from "@/lib/auth";
import { raiseIncident, runEscalations } from "@/lib/incidents";

describe("settings parsing", () => {
  it("falls back to defaults for blank, invalid or out-of-range values", () => {
    expect(envDefaults({ PUBLIC_DELAY_MINUTES: "" }).publicDelayMin).toBe(30);
    expect(envDefaults({ PUBLIC_DELAY_MINUTES: "0" }).publicDelayMin).toBe(30);
    expect(envDefaults({ PUBLIC_DELAY_MINUTES: "abc" }).publicDelayMin).toBe(30);
    expect(envDefaults({ PUBLIC_DELAY_MINUTES: " 45 " }).publicDelayMin).toBe(45);
    expect(envDefaults({ RETENTION_DAYS: "2" }).retentionDays).toBe(90);
    expect(envDefaults({ SMS_DRIVER: "TERMII" }).smsDriver).toBe("termii");
    expect(envDefaults({ SMS_DRIVER: "carrier-pigeon" }).smsDriver).toBe("log");
    expect(intOr("12.5", 7, 1, 100)).toBe(7);
  });
  it("saved values override env, bad saved values do not", () => {
    const d = envDefaults({});
    expect(mergeSettings({ publicDelayMin: 60 }, d).publicDelayMin).toBe(60);
    expect(mergeSettings({ publicDelayMin: -5 }, d).publicDelayMin).toBe(30);
    expect(mergeSettings({ publicDelayMin: "" }, d).publicDelayMin).toBe(30);
    expect(mergeSettings({ escalateToCentral: false }, d).escalateToCentral).toBe(false);
    expect(mergeSettings({ smsSenderId: "this sender id is far too long" }, d).smsSenderId).toBe("SafeCorr");
  });
  it("tenant rules ignore junk and use the platform ack default", () => {
    expect(settingsOf({}, 90).ackSeconds).toBe(90);
    expect(settingsOf({ ackSeconds: 300 }, 90).ackSeconds).toBe(300);
    expect(settingsOf({ ackSeconds: Number.NaN } as never, 90).ackSeconds).toBe(90);
  });
});

describe("escalation ladder", () => {
  const now = new Date(), past = new Date(now.getTime() - 1000);
  it("skips switched-off steps", () => {
    const i = { status: "open", ackDeadline: past, escalationLevel: 0, owningRoom: "operator" };
    expect(nextEscalation(i, now, 120)?.action).toBe("escalate_central");
    expect(nextEscalation(i, now, 120, { escalateToCentral: false, pageManagers: true, reminderMinutes: 5 })?.action).toBe("page_managers");
    const r = nextEscalation(i, now, 120, { escalateToCentral: false, pageManagers: false, reminderMinutes: 7 });
    expect(r?.action).toBe("remind");
    expect(r!.nextDeadline.getTime() - now.getTime()).toBe(7 * 60_000);
  });
});

describe("admin scoping", () => {
  const u = { id: "me" } as Viewer["user"];
  const owner: Viewer = { user: u, isSuperAdmin: false, memberships: [{ tenantId: "A", tenantName: "A", tenantType: "company", role: "owner_admin" }] };
  const sup: Viewer = { user: u, isSuperAdmin: true, memberships: [] };
  it("owner admins give only operator roles in their own organisation", () => {
    expect(canAssignRole(owner, { id: "A", type: "company" }, "control_operator")).toBe(true);
    expect(canAssignRole(owner, { id: "B", type: "company" }, "control_operator")).toBe(false);
    expect(canAssignRole(owner, { id: "A", type: "company" }, "central_operator")).toBe(false);
    expect(canAssignRole(sup, { id: "P", type: "platform" }, "central_operator")).toBe(true);
    expect(canAssignRole(sup, { id: "G", type: "agency" }, "owner_admin")).toBe(false);
  });
  it("owner admins manage only people wholly inside their organisations", () => {
    expect(canManageUser(owner, { id: "x", isSuperAdmin: false, memberships: [{ tenantId: "A" }] })).toBe(true);
    expect(canManageUser(owner, { id: "x", isSuperAdmin: false, memberships: [{ tenantId: "A" }, { tenantId: "B" }] })).toBe(false);
    expect(canManageUser(owner, { id: "me", isSuperAdmin: false, memberships: [{ tenantId: "A" }] })).toBe(false);
    expect(canManageUser(sup, { id: "y", isSuperAdmin: true, memberships: [] })).toBe(false);
  });
  it("password rules and temporary passwords", () => {
    expect(passwordProblem("short")).toBeTruthy();
    expect(passwordProblem("aaaaaaaaaaaa")).toBeTruthy();
    expect(passwordProblem("ngozi-secret-99", "ngozi")).toBeTruthy();
    expect(passwordProblem("Correct-Horse-42", "ngozi")).toBeNull();
    const t = tempPassword(); expect(t).toMatch(/^[A-Z][a-z]+-\d{4}-[A-Z][a-z]+$/); expect(passwordProblem(t)).toBeNull();
  });
});

describe("settings and organisations in the database", () => {
  let tenantId = "", vehicleId = "", userId = "";
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, outbox, audit_log, otp_codes, platform_settings restart identity cascade`);
    const [t] = await db.insert(schema.tenants).values({ name: "Rules Motors", slug: "rules", type: "company", phone: "2348030000001" }).returning();
    const [v] = await db.insert(schema.vehicles).values({ tenantId: t.id, plate: "RUL-1", seats: 14 }).returning();
    const [u] = await db.insert(schema.users).values({ username: "rules.op", displayName: "Op", passwordHash: "x" }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId: t.id, role: "control_operator" });
    tenantId = t.id; vehicleId = v.id; userId = u.id;
    invalidateSettings();
  });
  afterAll(async () => { await db.execute(rawSql`truncate platform_settings`); invalidateSettings(); await sql.end(); });

  it("a saved ack timer changes the next incident's deadline without a redeploy", async () => {
    await saveSettings({ defaultAckSeconds: 600 }, userId);
    expect((await getSettings()).defaultAckSeconds).toBe(600);
    const before = Date.now();
    const { incident } = await raiseIncident({ tripId: null, vehicleId, tenantId, trigger: "panic" });
    const secs = (incident.ackDeadline.getTime() - before) / 1000;
    expect(secs).toBeGreaterThan(590); expect(secs).toBeLessThan(615);
    await saveSettings({ defaultAckSeconds: null }, userId);
    expect((await getSettings()).defaultAckSeconds).toBe(envDefaults().defaultAckSeconds);
  });

  it("an organisation set to the central room sends alarms there, and the ladder setting is respected", async () => {
    await db.update(schema.tenants).set({ controlRoom: "central" }).where(eq(schema.tenants.id, tenantId));
    const { incident } = await raiseIncident({ tripId: null, vehicleId, tenantId, trigger: "crash" });
    expect(incident.owningRoom).toBe("central");
    await db.update(schema.tenants).set({ controlRoom: "own" }).where(eq(schema.tenants.id, tenantId));
    await saveSettings({ escalateToCentral: false }, userId);
    const { incident: own } = await raiseIncident({ tripId: null, vehicleId, tenantId, trigger: "tamper" });
    expect(own.owningRoom).toBe("operator");
    await db.update(schema.incidents).set({ ackDeadline: new Date(Date.now() - 1000) }).where(eq(schema.incidents.id, own.id));
    await runEscalations();
    const [after] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, own.id));
    expect(after.owningRoom).toBe("operator"); expect(after.escalationLevel).toBe(2);
  });

  it("members of a suspended organisation lose its roles", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect((await viewerFor(u)).memberships).toHaveLength(1);
    await db.update(schema.tenants).set({ status: "suspended" }).where(eq(schema.tenants.id, tenantId));
    expect((await viewerFor(u)).memberships).toHaveLength(0);
    await db.update(schema.tenants).set({ status: "active" }).where(eq(schema.tenants.id, tenantId));
  });
});
