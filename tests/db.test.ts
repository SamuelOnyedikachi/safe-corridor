import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { raiseIncident, verifyChain, acknowledge, confirm, runEscalations, appendEvent } from "@/lib/incidents";
import { processFix } from "@/lib/ingest";
import { publicTripStatus } from "@/lib/publicStatus";
import { encrypt } from "@/lib/crypto";
import { flushOutbox } from "@/lib/sms";

let tenantId = "", vehicleId = "", tripId = "", userId = "";
const path: [number, number][] = [[3.3792, 6.5244], [3.6476, 6.8322], [3.947, 7.3775]];

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
  await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
  await db.execute(rawSql`truncate tenants, users, outbox, audit_log, otp_codes restart identity cascade`);
  const [t] = await db.insert(schema.tenants).values({ name: "Test Motors", slug: "test", type: "company", phone: "2348030000000" }).returning();
  const [u] = await db.insert(schema.users).values({ username: "op", displayName: "Operator", passwordHash: "x" }).returning();
  await db.insert(schema.memberships).values({ userId: u.id, tenantId: t.id, role: "control_operator" });
  const [r] = await db.insert(schema.routes).values({ tenantId: t.id, name: "Lagos – Ibadan", origin: "Lagos", destination: "Ibadan", path, expectedMinutes: 150, bufferM: 1000 }).returning();
  const [v] = await db.insert(schema.vehicles).values({ tenantId: t.id, plate: "TST-1", seats: 14 }).returning();
  const [trip] = await db.insert(schema.trips).values({ tenantId: t.id, vehicleId: v.id, routeId: r.id, code: "SC-TEST1", status: "departed", scheduledAt: new Date(Date.now() - 3 * 3_600_000), departedAt: new Date(Date.now() - 3 * 3_600_000) }).returning();
  await db.insert(schema.passengers).values({ tripId: trip.id, seatNo: 1, nameEnc: encrypt("Ada Obi"), nokNameEnc: encrypt("Uche Obi"), nokPhoneEnc: encrypt("2348031112222") });
  tenantId = t.id; vehicleId = v.id; tripId = trip.id; userId = u.id;
});
afterAll(async () => { await sql.end(); });

describe("incident timeline", () => {
  it("dedupes repeats and keeps a verifiable hash chain", async () => {
    const a = await raiseIncident({ tripId, vehicleId, tenantId, trigger: "panic", lat: 6.8, lon: 3.6, data: { nested: { b: 1, a: 2 } } });
    const b = await raiseIncident({ tripId, vehicleId, tenantId, trigger: "panic", lat: 6.8, lon: 3.6 });
    expect(a.created).toBe(true); expect(b.created).toBe(false); expect(b.incident.id).toBe(a.incident.id);
    expect(a.incident.owningRoom).toBe("operator");
    expect(await verifyChain(a.incident.id)).toBe(true);
    await db.update(schema.incidentEvents).set({ note: "edited later" }).where(eq(schema.incidentEvents.incidentId, a.incident.id));
    expect(await verifyChain(a.incident.id)).toBe(false);
  });

  it("escalates an unacknowledged alarm to the central room", async () => {
    const { incident } = await raiseIncident({ tripId, vehicleId, tenantId, trigger: "crash", lat: 6.8, lon: 3.6 });
    await db.update(schema.incidents).set({ ackDeadline: new Date(Date.now() - 1000) }).where(eq(schema.incidents.id, incident.id));
    expect(await runEscalations()).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incident.id));
    expect(after.owningRoom).toBe("central"); expect(after.escalationLevel).toBe(1);
    await acknowledge(incident.id, userId);
    await db.update(schema.incidents).set({ ackDeadline: new Date(Date.now() - 1000) }).where(eq(schema.incidents.id, incident.id));
    await runEscalations();
    const [acked] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incident.id));
    expect(acked.escalationLevel).toBe(1);
    expect(await verifyChain(incident.id)).toBe(true);
  });

  it("messages next of kin only when an emergency is confirmed", async () => {
    const before = (await db.select().from(schema.outbox).where(eq(schema.outbox.purpose, "nok_emergency"))).length;
    const { incident } = await raiseIncident({ tripId, vehicleId, tenantId, trigger: "tamper", lat: 6.8, lon: 3.6 });
    expect((await db.select().from(schema.outbox).where(eq(schema.outbox.purpose, "nok_emergency"))).length).toBe(before);
    await confirm(incident.id, userId, "Driver confirmed robbery");
    const msgs = await db.select().from(schema.outbox).where(eq(schema.outbox.purpose, "nok_emergency"));
    expect(msgs.length).toBe(before + 1);
    expect(msgs[0].body).not.toMatch(/\d+\.\d{3}/); // no coordinates in family messages
    const [i] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, incident.id));
    expect(i.legalHold).toBe(true);
    expect(await flushOutbox()).toBeGreaterThan(0);
    await appendEvent(incident.id, "note", userId, "done");
    expect(await verifyChain(incident.id)).toBe(true);
  });
});

describe("ingest", () => {
  it("raises deviation after two fresh off-route fixes a minute apart and stores late fixes without alarms", async () => {
    await db.update(schema.trips).set({ lastFixAt: null }).where(eq(schema.trips.id, tripId));
    const first = await processFix(vehicleId, { at: new Date(Date.now() - 80_000), lat: 6.829, lon: 3.749, speedKph: 50 }, "tracker");
    expect(first.raised).not.toContain("deviation"); // one fix could be a GPS glitch
    const r = await processFix(vehicleId, { at: new Date(), lat: 6.83, lon: 3.75, speedKph: 50 }, "tracker");
    expect(r.raised).toContain("deviation");
    const future = await processFix(vehicleId, { at: new Date(Date.now() + 3_600_000), lat: 6.9, lon: 3.9, speedKph: 50 }, "tracker");
    expect(future.late).toBe(true); // a future-stamped fix cannot hide the real ones that follow
    const late = await processFix(vehicleId, { at: new Date(Date.now() - 60 * 60_000), lat: 6.9, lon: 3.9, speedKph: 50 }, "tracker");
    expect(late.late).toBe(true); expect(late.raised).toHaveLength(0);
    const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
    expect(t.lastLon).toBeCloseTo(3.75); // late fix did not move the vehicle back in time
  });
});

describe("public status", () => {
  it("is delayed, town-level and never exposes coordinates or names", async () => {
    await db.insert(schema.positions).values({ vehicleId, tripId, at: new Date(Date.now() - 45 * 60_000), lat: 6.84, lon: 3.64, source: "tracker" });
    const s = await publicTripStatus("sc-test1");
    expect(s?.headline).toMatch(/Near .* area/);
    const json = JSON.stringify(s);
    expect(json).not.toMatch(/6\.84|3\.64|Ada|TST-1/);
    expect(await publicTripStatus("SC-NOPE")).toBeNull();
  });
});

describe("map feed and demo activity", () => {
  it("adds demo data, keeps the public view delayed and masked, gives operators live data only for their fleet, and removes demo data cleanly", async () => {
    const { addDemo, removeDemo, advanceDemo, demoActive } = await import("@/lib/demo");
    const { mapFeed, invalidateFeed } = await import("@/lib/liveMap");
    const realTrips = (await db.select().from(schema.trips)).length;
    const added = await addDemo();
    expect(added.added).toBe(true);
    expect(added.trips).toBeGreaterThan(40);
    expect(await demoActive()).toBe(true);
    expect((await addDemo()).added).toBe(false);
    expect(await advanceDemo()).toBeGreaterThan(20);

    invalidateFeed();
    const pub = await mapFeed(null);
    expect(pub.viewer.mode).toBe("delayed");
    expect(pub.demo).toBe(true);
    expect(pub.vehicles.every((v) => v.mode === "delayed" && v.code === null && v.speedKph === null && v.state === null && v.plate.includes("•••"))).toBe(true);
    expect(pub.advisories.every((a) => a.polygon === null && a.notes === null)).toBe(true);
    expect(JSON.stringify(pub)).not.toMatch(/"SC-[A-Z0-9]{5}"|Ada Obi|TST-1|nok/);

    const [u] = await db.select().from(schema.users).where(eq(schema.users.username, "op"));
    const op = { user: u, isSuperAdmin: false, memberships: [{ tenantId, tenantName: "Test Motors", tenantType: "company", role: "control_operator" as const }] };
    invalidateFeed();
    const mine = await mapFeed(op);
    expect(mine.viewer.mode).toBe("mixed");
    const own = mine.vehicles.filter((v) => v.operator === "Test Motors");
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((v) => v.mode === "live" && v.code)).toBe(true);
    expect(mine.vehicles.filter((v) => v.operator !== "Test Motors").every((v) => v.mode === "delayed" && v.code === null)).toBe(true);

    const removed = await removeDemo();
    expect(removed.tenants).toBe(8);
    expect(await demoActive()).toBe(false);
    expect((await db.select().from(schema.trips)).length).toBe(realTrips);
    expect((await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "test"))).length).toBe(1);
  });
});
