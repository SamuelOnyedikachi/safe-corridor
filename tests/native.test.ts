/** Android app endpoints: BSSID hashing, Wi-Fi limits and consent, rotating Bluetooth IDs, activity events, config. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import { normBssid, hashBssid } from "@/lib/native";

describe("native (pure)", () => {
  it("normalises and hashes BSSIDs", () => {
    expect(normBssid("AA:BB:CC:dd:ee:01")).toBe("aabbccddee01");
    expect(normBssid("ff:ff:ff:ff:ff:ff")).toBeNull();
    expect(normBssid("nope")).toBeNull();
    const h = hashBssid("aabbccddee01");
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).not.toContain("aabbcc");
    expect(hashBssid("aabbccddee01")).toBe(h);
  });
});

describe("DB: native app data", () => {
  let a = "", b = "";
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, platform_settings restart identity cascade`);
    a = (await db.insert(schema.users).values({ username: "nv-a", displayName: "Ada Obi", passwordHash: "x" }).returning())[0].id;
    b = (await db.insert(schema.users).values({ username: "nv-b", displayName: "Tunde Bello", passwordHash: "x" }).returning())[0].id;
  });
  afterAll(async () => { await sql.end(); });

  it("ignores Wi-Fi until switched on, never stores SSIDs, and allows 4 scans per 2 minutes", async () => {
    const { ingestWifi } = await import("@/lib/native");
    const { setConsent } = await import("@/lib/movement/server");
    const scan = { at: Date.now(), lat: 6.6, lon: 3.35, aps: [{ bssid: "aa:bb:cc:dd:ee:01", rssi: -50, ssid: "Home WiFi" }, { bssid: "AA:BB:CC:DD:EE:01", rssi: -51 }, { bssid: "bad" }, { bssid: "aa:bb:cc:dd:ee:02", rssi: -70 }] };
    expect((await ingestWifi(a, scan)).reason).toBe("off");
    await setConsent(a, { location: true, motion: true, wifi: true, nearby: true }, null);
    expect((await ingestWifi(a, scan)).accepted).toBe(2);
    const rows = await db.select().from(schema.wifiScans).where(eq(schema.wifiScans.userId, a));
    expect(JSON.stringify(rows)).not.toMatch(/Home WiFi|aabbccddee01|aa:bb/i);
    for (let i = 0; i < 3; i++) await ingestWifi(a, scan);
    expect((await ingestWifi(a, scan)).reason).toBe("rate");
    // Switching Wi-Fi off deletes the scans.
    await setConsent(a, { location: true, motion: true, wifi: false }, null);
    expect(await db.select().from(schema.wifiScans).where(eq(schema.wifiScans.userId, a))).toHaveLength(0);
  });

  it("resolves rotating Bluetooth IDs to people, not to myself", async () => {
    const { bleTokens, ingestBle, nearbyPeople } = await import("@/lib/native");
    const { setConsent } = await import("@/lib/movement/server");
    await setConsent(b, { location: true, motion: false, nearby: true }, null);
    const tb = await bleTokens(b);
    const ta = await bleTokens(a);
    expect(tb).toHaveLength(2);
    expect(tb[0].token).not.toBe(tb[1].token);
    expect((await bleTokens(b))[0].token).toBe(tb[0].token); // stable within the window
    const r = await ingestBle(a, { at: Date.now(), seen: [{ token: tb[0].token, rssi: -60 }, { token: ta[0].token }, { token: "0000000000000000" }] });
    expect(r.accepted).toBe(1);
    const near = await nearbyPeople(a, new Date(Date.now() - 60_000), new Date(Date.now() + 60_000));
    expect(near).toEqual([{ userId: b, times: 1 }]);
  });

  it("stores activity transitions only with motion on, and reports config", async () => {
    const { ingestActivity, nativeConfig, myDevices } = await import("@/lib/native");
    expect((await ingestActivity(b, [{ at: Date.now(), activity: "in_vehicle" }])).accepted).toBe(0);
    expect((await ingestActivity(a, [{ at: Date.now(), activity: "in_vehicle" }, { at: Date.now(), activity: "teleport" }])).accepted).toBe(1);
    const c = await nativeConfig(a, { installId: "install-0001", platform: "ios" });
    expect(c).toMatchObject({ location: true, motion: true, wifi: false, nearby: true, rideAvailable: false });
    await nativeConfig(a, { installId: "install-0001", platform: "android", appVersion: "1.0.0" });
    expect(await myDevices(a)).toHaveLength(1);
  });
});
