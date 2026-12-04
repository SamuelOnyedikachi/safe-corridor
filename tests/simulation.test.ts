/** The Simulation switch: state must ignore the walkthrough sample tenants (the cause of "it never turns on"), toggle for real, and be super-admin only. */
import { describe, it, expect, beforeAll } from "vitest";
import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { simulationStatus, switchSimulation, demoActive } from "@/lib/demo";

import { invalidateFeed, liveModel } from "@/lib/liveMap";

describe("simulation switch", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`);
    await db.delete(schema.riskCorridors); await db.delete(schema.landmarks); await db.delete(schema.advisories);
  });

  it("sample (walkthrough) tenants do not count as the simulation being on", async () => {
    await db.insert(schema.tenants).values({ name: "Garden City Motors", slug: "sc-demo-lines", type: "company", isDemo: true });
    expect(await demoActive()).toBe(false);
    expect((await simulationStatus()).on).toBe(false);
    invalidateFeed();
    expect((await liveModel()).demo).toBe(false); // the old check said true here, so the button could only ever "remove"
  });

  it("turns On for real, shows on the live feed, is idempotent, then Off removes only simulation rows", async () => {
    const real = (await db.insert(schema.tenants).values({ name: "Ojota Express", slug: "real-ojota", type: "company" }).returning())[0]!;
    const on = await switchSimulation(true);
    expect(on.changed).toBe(true);
    expect(on.status.on).toBe(true);
    expect(on.status.operators).toBeGreaterThan(0);
    expect(on.status.tripsOnRoad).toBeGreaterThan(0);
    invalidateFeed();
    const m = await liveModel();
    expect(m.demo).toBe(true);
    expect(m.trips.length).toBeGreaterThan(0);

    expect((await switchSimulation(true)).changed).toBe(false);

    const off = await switchSimulation(false);
    expect(off.changed).toBe(true);
    expect(off.status.on).toBe(false);
    invalidateFeed();
    const m2 = await liveModel();
    expect(m2.demo).toBe(false);
    expect(m2.trips.length).toBe(0);
    const left = (await db.select().from(schema.tenants)).map((t) => t.slug).sort();
    expect(left).toEqual(["real-ojota", "sc-demo-lines"]);
    expect(real.id).toBeTruthy();
    expect((await switchSimulation(false)).changed).toBe(false);
  }, 60000);
});

describe("simulation action is super admin only and needs confirmation", () => {
  it("refuses without a super admin session or a confirmation", async () => {
    const { setSimulation } = await import("@/app/admin/actions");
    const fd = new FormData(); fd.set("state", "on");
    await expect(setSimulation({}, fd)).rejects.toBeTruthy(); // no session in tests: the action throws before touching anything
    expect((await simulationStatus()).on).toBe(false);
  });
});
