import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql as rawSql, eq, and, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, schema, sql } from "@/db";
import type { Viewer } from "@/lib/auth";
import { selectNearby, alertText, runProximity, runProximityTick, isMajor, type Candidate } from "@/lib/proximity";
import { computeLevel, levelFromChecks, captureProblems, departureProblem, ninProvider, checksDone } from "@/lib/verification";
import { parseVerification, VERIFICATION_DEFAULTS, effectiveMinLevel, mergeSettings, envDefaults, invalidateSettings } from "@/lib/settings";
import { canViewManifest } from "@/lib/permissions";
import { hmacSha512, checkSha512 } from "@/lib/payments/sign";
import { paystack } from "@/lib/payments/paystack";
import { monnify } from "@/lib/payments/monnify";
import { mock, mockEvent } from "@/lib/payments/mock";
import { providerName, providerProblems } from "@/lib/payments";
import { feedTargets } from "@/lib/agency";
import { parseTicketScan, insidePark } from "@/lib/arrival";
import { textPdf } from "@/lib/pdf";
import { escposTicket } from "@/lib/thermal";
import { appManifest, canUseApp, APP_SLUGS } from "@/lib/apps";
import { encrypt, hmac, ticketToken } from "@/lib/crypto";
import type { LngLat } from "@/lib/geo";

const viewer = (over: Partial<Viewer>): Viewer => ({ user: { id: "u" }, isSuperAdmin: false, memberships: [], ...over } as unknown as Viewer);
const m = (role: string, tenantId = "T1") => ({ role, tenantId, tenantName: "x", tenantType: "company" }) as Viewer["memberships"][number];

describe("proximity selection (pure)", () => {
  // A straight north-south corridor: 0.01° latitude ≈ 1.11 km.
  const path: LngLat[] = [[7, 8], [7, 9]];
  const cand = (id: string, lat: number, lon = 7, p = path): Candidate => ({ tripId: id, vehicleId: "v" + id, driverUserId: "d" + id, tenantId: "T", lat, lon, path: p, bufferM: 1000 });
  const s = { proximityRadiusKm: 5, proximityAheadKm: 30 };
  it("takes vehicles within the radius and excludes the incident vehicle", () => {
    const out = selectNearby([7, 8.5], [cand("a", 8.52), cand("self", 8.5), cand("far", 8.9, 7.5)], s, "vself");
    expect(out.map((x) => x.tripId)).toEqual(["a"]);
    expect(out[0].reason).toBe("radius");
    expect(out[0].distanceM).toBeGreaterThan(2000);
    expect(out[0].distanceM).toBeLessThan(2500);
  });
  it("adds vehicles behind on the same corridor heading to the incident, within aheadKm", () => {
    const out = selectNearby([7, 8.5], [cand("behind", 8.3), cand("tooFar", 8.1), cand("past", 8.7)], s);
    expect(out.map((x) => [x.tripId, x.reason])).toEqual([["behind", "ahead"]]);
  });
  it("ignores the corridor rule when the incident is off that vehicle's route", () => {
    expect(selectNearby([7.3, 8.5], [cand("behind", 8.3)], s)).toEqual([]);
    expect(selectNearby([7, 8.5], [cand("behind", 8.3)], { proximityRadiusKm: 5, proximityAheadKm: 0 })).toEqual([]);
  });
  it("never reveals duress in the driver text", () => {
    const t = alertText("duress", { tripId: "a", vehicleId: "v", driverUserId: "d", tenantId: "T", reason: "radius", distanceM: 2300 }, "Lokoja");
    expect(t).toContain("security alert");
    expect(t).not.toMatch(/duress|pin/i);
    expect(t).toContain("2.3 km");
  });
  it("counts major triggers and any confirmed incident", () => {
    expect(isMajor({ trigger: "panic", status: "open" })).toBe(true);
    expect(isMajor({ trigger: "long_stop", status: "open" })).toBe(false);
    expect(isMajor({ trigger: "long_stop", status: "confirmed" })).toBe(true);
  });
});

describe("configurable verification", () => {
  const V = VERIFICATION_DEFAULTS;
  it("is lenient by default: nothing blocks, a missing NIN never blocks", () => {
    expect(V.minLevel).toBe(0);
    expect(captureProblems(V, { phone: false, nin: false, photoId: false })).toBeNull();
    expect(departureProblem(V, 0, { checks: {}, level: 0, hasNin: false, hasPhone: false })).toBeNull();
  });
  it("blocks only what the super admin made required", () => {
    const strict = parseVerification({ ...V, ninCapture: "required", photoId: "required", nokCall: "required" });
    expect(captureProblems(strict, { phone: true, nin: false, photoId: true })).toMatch(/NIN is required/);
    expect(captureProblems(strict, { phone: true, nin: true, photoId: false })).toMatch(/photo ID/);
    expect(departureProblem(strict, 0, { checks: { photoId: { type: "passport", at: "", by: "" } }, level: 0, hasNin: true, hasPhone: true })).toMatch(/next-of-kin/);
  });
  it("uses the higher of the platform and operator minimum (operators raise, never lower)", () => {
    expect(effectiveMinLevel(2, 1)).toBe(2);
    expect(effectiveMinLevel(1, 3)).toBe(3);
    expect(departureProblem({ ...V, minLevel: 2 }, 0, { checks: {}, level: 1, hasNin: false, hasPhone: true })).toMatch(/L2/);
  });
  it("computes the ladder from the checks done", () => {
    expect(computeLevel({})).toBe(0);
    expect(levelFromChecks({ nokCall: { at: "", by: "" } } as never)).toBe(1);
    expect(levelFromChecks({ nokCall: { at: "", by: "" }, phoneOtp: { at: "" }, nin: { status: "verified", at: "", provider: "mock" } } as never)).toBe(3);
    expect(checksDone({ phonePresent: true } as never, true)).toEqual(expect.arrayContaining(["NIN recorded"]));
  });
  it("rejects garbage modes and clamps the level", () => {
    const p = parseVerification({ nin: "maybe", minLevel: 9 });
    expect(p.nin).toBe("optional");
    expect(p.minLevel).toBe(0); // out of range falls back to the lenient default
    expect(parseVerification({ minLevel: 2 }).minLevel).toBe(2);
  });
  it("NIN provider stub: none = unavailable; mock is deterministic", async () => {
    expect((await ninProvider({ NIN_PROVIDER: "none" }).verify("12345678901", "A")).status).toBe("unavailable");
    expect((await ninProvider({}).verify("12345678901", "A")).status).toBe("unavailable");
    const mk = ninProvider({ NIN_PROVIDER: "mock" });
    expect((await mk.verify("12345678901", "A")).status).toBe("verified");
    expect((await mk.verify("12345678900", "A")).status).toBe("not_found");
    expect((await mk.verify("12345678909", "A")).status).toBe("mismatch");
  });
});

describe("CisTech manifest read setting", () => {
  const sa = viewer({ isSuperAdmin: true });
  const central = viewer({ memberships: [m("central_operator", "P")] });
  const clerk = viewer({ memberships: [m("park_clerk", "T1")] });
  const agency = viewer({ memberships: [m("agency_officer", "A")] });
  const pm = viewer({ memberships: [m("park_manager", "PA")] });
  const trip = { tenantId: "T1", destParkTenantIds: ["PA"] };
  it("incident_only (default): super admin always reads; central reads during an active incident", () => {
    expect(canViewManifest(sa, trip, { activeIncident: false, agencyGranted: false, cistechRead: "incident_only" })).toBe(true);
    expect(canViewManifest(sa, trip, { activeIncident: true, agencyGranted: false, cistechRead: "incident_only" })).toBe(true);
    expect(canViewManifest(central, trip, { activeIncident: false, agencyGranted: false, cistechRead: "incident_only" })).toBe(false);
    expect(canViewManifest(central, trip, { activeIncident: true, agencyGranted: false, cistechRead: "incident_only" })).toBe(true);
  });
  it("always: super admin and central read any manifest", () => {
    for (const v of [sa, central]) expect(canViewManifest(v, trip, { activeIncident: false, agencyGranted: false, cistechRead: "always" })).toBe(true);
  });
  it("does not widen anyone else", () => {
    expect(canViewManifest(agency, trip, { activeIncident: false, agencyGranted: false, cistechRead: "always" })).toBe(false);
    expect(canViewManifest(agency, trip, { activeIncident: true, agencyGranted: true, cistechRead: "incident_only" })).toBe(true);
    expect(canViewManifest(clerk, trip, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(clerk, { tenantId: "T2" }, { activeIncident: false, agencyGranted: false, cistechRead: "always" })).toBe(false);
    expect(canViewManifest(pm, trip, { activeIncident: false, agencyGranted: false })).toBe(true);
    expect(canViewManifest(pm, { tenantId: "T1", destParkTenantIds: ["OTHER"] }, { activeIncident: false, agencyGranted: false })).toBe(false);
  });
  it("defaults to incident_only and accepts the env override", () => {
    expect(envDefaults({}).cistechManifestRead).toBe("incident_only");
    expect(envDefaults({ CISTECH_MANIFEST_READ: "always" }).cistechManifestRead).toBe("always");
    expect(mergeSettings({ cistechManifestRead: "bogus" }, envDefaults({})).cistechManifestRead).toBe("incident_only");
  });
});

describe("payment webhook signatures", () => {
  const body = JSON.stringify({ event: "charge.success", data: { reference: "SCB-0000000001", amount: 4500000, status: "success" } });
  it("Paystack: HMAC-SHA512 of the raw body with the secret key in x-paystack-signature", () => {
    process.env.PAYSTACK_SECRET_KEY = "sk_test_abc";
    const sig = hmacSha512("sk_test_abc", body);
    expect(paystack.verifySignature(body, new Headers({ "x-paystack-signature": sig }))).toBe(true);
    expect(paystack.verifySignature(body + " ", new Headers({ "x-paystack-signature": sig }))).toBe(false);
    expect(paystack.verifySignature(body, new Headers({ "x-paystack-signature": hmacSha512("other", body) }))).toBe(false);
    expect(paystack.verifySignature(body, new Headers())).toBe(false);
    expect(paystack.parseWebhook(JSON.parse(body))).toMatchObject({ reference: "SCB-0000000001", amountKobo: 4500000, status: "success" });
    delete process.env.PAYSTACK_SECRET_KEY;
    expect(paystack.verifySignature(body, new Headers({ "x-paystack-signature": sig }))).toBe(false); // no key = never valid
  });
  it("Monnify: HMAC-SHA512 with the secret key in monnify-signature; naira converted to kobo", () => {
    process.env.MONNIFY_SECRET_KEY = "mon_secret";
    const mb = JSON.stringify({ eventType: "SUCCESSFUL_TRANSACTION", eventData: { paymentReference: "SCB-0000000002", amountPaid: 45000, paymentStatus: "PAID" } });
    expect(monnify.verifySignature(mb, new Headers({ "monnify-signature": hmacSha512("mon_secret", mb) }))).toBe(true);
    expect(monnify.verifySignature(mb, new Headers({ "x-paystack-signature": hmacSha512("mon_secret", mb) }))).toBe(false);
    expect(monnify.parseWebhook(JSON.parse(mb))).toMatchObject({ reference: "SCB-0000000002", amountKobo: 4_500_000, status: "success" });
    delete process.env.MONNIFY_SECRET_KEY;
  });
  it("mock: signed with the derived mock key, rejected when tampered", () => {
    const ev = mockEvent("SCB-0000000003", 100);
    expect(mock.verifySignature(ev.body, new Headers({ "x-paystack-signature": ev.signature }))).toBe(true);
    expect(mock.verifySignature(ev.body.replace("100", "1"), new Headers({ "x-paystack-signature": ev.signature }))).toBe(false);
  });
  it("constant-time check refuses odd input", () => {
    expect(checkSha512("k", "b", "zz")).toBe(false);
    expect(checkSha512("", "b", hmacSha512("", "b"))).toBe(false);
  });
  it("provider switch defaults to mock and reports missing keys", () => {
    expect(providerName({})).toBe("mock");
    expect(providerName({ PAYMENT_PROVIDER: "Monnify" })).toBe("monnify");
    expect(providerName({ PAYMENT_PROVIDER: "stripe" })).toBe("mock");
    expect(providerProblems({ PAYMENT_PROVIDER: "paystack" }).join(" ")).toMatch(/PAYSTACK_SECRET_KEY/);
    expect(providerProblems({ PAYMENT_PROVIDER: "monnify" }).join(" ")).toMatch(/MONNIFY/);
  });
});

describe("agency auto feed, tickets, PDFs, apps", () => {
  const ags = [
    { id: "pol", agencyKind: "police", coverageStates: [] as string[] }, { id: "nscdc-kogi", agencyKind: "nscdc", coverageStates: ["Kogi"] },
    { id: "frsc", agencyKind: "frsc", coverageStates: [] as string[] }, { id: "nema", agencyKind: "nema", coverageStates: [] as string[] }, { id: "none", agencyKind: null, coverageStates: [] as string[] },
  ];
  it("routes by trigger, severity and state", () => {
    expect(feedTargets("panic", "high", "Kogi", ags).map((a) => a.id)).toEqual(["pol", "nscdc-kogi"]);
    expect(feedTargets("panic", "high", "Lagos", ags).map((a) => a.id)).toEqual(["pol"]);
    expect(feedTargets("crash", "high", null, ags).map((a) => a.id)).toEqual(["frsc", "nema"]);
    expect(feedTargets("panic", "medium", "Kogi", ags)).toEqual([]);
    expect(feedTargets("long_stop", "high", "Kogi", ags)).toEqual([]);
  });
  it("parses scanned tickets (URL or id.token)", () => {
    const id = "0b9c7c8e-3a43-4a8e-9a55-3f0c2f6d1a11";
    expect(parseTicketScan(`https://sc.example.ng/ticket/${id}?t=abcdefghij12`)).toEqual({ pid: id, token: "abcdefghij12" });
    expect(parseTicketScan(`${id}.abcdefghij12`)).toEqual({ pid: id, token: "abcdefghij12" });
    expect(parseTicketScan("hello")).toBeNull();
    expect(insidePark(7.0, 4.8, { lon: 7.0, lat: 4.8, radiusM: 300 })).toBe(true);
    expect(insidePark(7.01, 4.8, { lon: 7.0, lat: 4.8, radiusM: 300 })).toBe(false);
  });
  it("writes a valid, deterministic PDF and ESC/POS bytes", () => {
    const a = textPdf([{ text: "Line 1" }, { text: "Fare ₦45,000 → ok", bold: true }], { title: "T" }), b = textPdf([{ text: "Line 1" }, { text: "Fare ₦45,000 → ok", bold: true }], { title: "T" });
    expect(a.subarray(0, 5).toString()).toBe("%PDF-");
    expect(a.toString("latin1")).toContain("%%EOF");
    expect(a.equals(b)).toBe(true);
    const e = escposTicket(["SAFE CORRIDOR", "Seat 4"], "https://x/ticket/1?t=2");
    expect(e[0]).toBe(0x1b);
    expect(e.includes(Buffer.from("Seat 4"))).toBe(true);
  });
  it("each app has its own manifest scoped to its slug", () => {
    for (const s of APP_SLUGS) {
      const mf = appManifest(s);
      expect(mf.start_url).toBe(`/app/${s}`);
      expect(mf.scope).toBe(`/app/${s}`);
      expect(mf.display).toBe("standalone");
      expect(mf.icons.some((i) => i.sizes === "512x512")).toBe(true);
    }
    expect(canUseApp(viewer({ memberships: [m("driver")] }), "driver")).toBe(true);
    expect(canUseApp(viewer({ memberships: [m("driver")] }), "agency")).toBe(false);
    expect(canUseApp(viewer({ memberships: [m("park_manager")] }), "park")).toBe(true);
    expect(canUseApp(viewer({}), "passenger")).toBe(true);
  });
});

/* ------------------------------- database ------------------------------- */

describe("end-to-end flow (DB): proximity, manifest seal, booking, settlement, import, demo seed", () => {
  let tenantId = "", tenant2 = "", userId = "", routeId = "", parkA = "", parkB = "";
  const path: LngLat[] = [[7.0, 8.0], [7.0, 9.0]];
  const veh = async (t: string, plate: string, seats = 14) => (await db.insert(schema.vehicles).values({ tenantId: t, plate, seats }).returning())[0].id;
  const driver = async (name: string, t: string) => {
    const [u] = await db.insert(schema.users).values({ username: name, displayName: name, passwordHash: "x", phone: `234803${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}` }).returning();
    await db.insert(schema.memberships).values({ userId: u.id, tenantId: t, role: "driver" });
    return u.id;
  };
  const trip = async (t: string, vehicleId: string, drv: string | null, status: "boarding" | "departed", lat?: number, fare = 1_000_000) =>
    (await db.insert(schema.trips).values({ tenantId: t, routeId, vehicleId, driverUserId: drv, code: `T-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, scheduledAt: new Date(Date.now() + 3_600_000), status, fareKobo: fare, lastLat: lat ?? null, lastLon: lat != null ? 7.0 : null, lastFixAt: lat != null ? new Date() : null, parkId: parkA, destParkId: parkB }).returning())[0];

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refusing to run DB tests against a non-test database");
    await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    await db.execute(rawSql`truncate tenants, users, audit_log, outbox, otp_codes, platform_settings restart identity cascade`);
    invalidateSettings();
    const [t] = await db.insert(schema.tenants).values({ name: "P6 Lines", slug: "p6-lines", type: "company" }).returning();
    const [t2] = await db.insert(schema.tenants).values({ name: "P6 Shuttle", slug: "p6-shuttle", type: "company" }).returning();
    tenantId = t.id; tenant2 = t2.id;
    const [u] = await db.insert(schema.users).values({ username: "p6clerk", displayName: "P6 Clerk", passwordHash: "x" }).returning();
    userId = u.id;
    await db.insert(schema.memberships).values({ userId, tenantId, role: "park_clerk" });
    parkA = (await db.insert(schema.parks).values({ tenantId, name: "P6 A", lat: 8.0, lon: 7.0 }).returning())[0].id;
    parkB = (await db.insert(schema.parks).values({ tenantId, name: "P6 B", lat: 9.0, lon: 7.0, radiusM: 400 }).returning())[0].id;
    routeId = (await db.insert(schema.routes).values({ tenantId, name: "A – B", origin: "P6 A", destination: "P6 B", originParkId: parkA, destParkId: parkB, path, expectedMinutes: 300, bufferM: 1000, fareKobo: 1_000_000 }).returning())[0].id;
  });
  afterAll(async () => { await sql.end(); });

  it("warns nearby drivers once per incident, rate-limits rescans and per-driver alerts, and falls back to SMS", async () => {
    const { raiseIncident } = await import("@/lib/incidents");
    const d1 = await driver("p6d1", tenantId), d2 = await driver("p6d2", tenant2), d3 = await driver("p6d3", tenantId);
    const tA = await trip(tenantId, await veh(tenantId, "P6-A"), d1, "departed", 8.5);
    const tNear = await trip(tenant2, await veh(tenant2, "P6-N"), d2, "departed", 8.52);   // ~2.2 km away, other operator
    const tFar = await trip(tenantId, await veh(tenantId, "P6-F"), d3, "departed", 8.95);  // ~50 km: not warned
    const { incident } = await raiseIncident({ tripId: tA.id, vehicleId: tA.vehicleId, tenantId, trigger: "panic", lat: 8.5, lon: 7.0 });
    const alerts = await db.select().from(schema.proximityAlerts).where(eq(schema.proximityAlerts.incidentId, incident.id));
    expect(alerts.map((a) => a.tripId)).toEqual([tNear.id]);
    expect(alerts[0].status).toBe("sent");
    const [msg] = await db.select().from(schema.messages).where(eq(schema.messages.id, alerts[0].messageId!));
    expect(msg.toUserId).toBe(d2);
    expect(msg.ackRequired).toBe(true);
    expect(msg.scope).toBe("proximity");
    expect(msg.body).not.toMatch(/duress/i);
    // Re-scan: deduplicated (no second message), then rate-limited.
    const again = await runProximity(incident.id);
    expect(again).toMatchObject({ scanned: true, sent: 0 });
    expect((await runProximity(incident.id)).scanned).toBe(false);
    expect((await db.select().from(schema.messages).where(eq(schema.messages.toUserId, d2))).length).toBe(1);
    // Timeline event
    const ev = await db.select().from(schema.incidentEvents).where(and(eq(schema.incidentEvents.incidentId, incident.id), eq(schema.incidentEvents.type, "proximity_alert")));
    expect(ev.length).toBe(1);
    // SMS fallback after 2 minutes without acknowledgement.
    const tick = await runProximityTick(new Date(Date.now() + 3 * 60_000));
    expect(tick.sms).toBe(1);
    const [after] = await db.select().from(schema.messages).where(eq(schema.messages.id, msg.id));
    expect(after.smsAt).not.toBeNull();
    const sms = await db.select().from(schema.outbox).where(eq(schema.outbox.purpose, "proximity_alert"));
    expect(sms.length).toBe(1);
    // Acknowledge
    const { ackMessage, pendingAlerts } = await import("@/lib/messages");
    expect((await pendingAlerts(d2)).length).toBe(1);
    await ackMessage(d2, msg.id);
    expect((await pendingAlerts(d2)).length).toBe(0);
    expect(tFar).toBeTruthy();
  });

  it("caps alerts per driver at 3 per 10 minutes (the rest are recorded as suppressed)", async () => {
    const { raiseIncident } = await import("@/lib/incidents");
    const target = await driver("p6target", tenant2);
    await trip(tenant2, await veh(tenant2, "P6-TGT"), target, "departed", 8.3);
    for (let i = 0; i < 4; i++) {
      const t = await trip(tenantId, await veh(tenantId, `P6-S${i}`), null, "departed", 8.3 + i * 0.001);
      await raiseIncident({ tripId: t.id, vehicleId: t.vehicleId, tenantId, trigger: "crash", lat: 8.3, lon: 7.0 });
    }
    const rows = await db.select().from(schema.proximityAlerts).where(eq(schema.proximityAlerts.driverUserId, target));
    expect(rows.filter((r) => r.status === "sent").length).toBe(3);
    expect(rows.filter((r) => r.status === "suppressed").length).toBe(1);
  });

  it("seals the manifest at close (PDF + SHA-256), records the 5% fee, and settles", async () => {
    const { closeManifest, verifyManifestPdf, buildManifestPdf } = await import("@/lib/manifest");
    const { runSettlement, ledgerTotals } = await import("@/lib/settlement");
    const t = await trip(tenantId, await veh(tenantId, "P6-M"), null, "boarding");
    await db.insert(schema.passengers).values([
      { tripId: t.id, seatNo: 1, nameEnc: encrypt("Ada Test"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("2348030000001"), ninEnc: encrypt("12345678901"), ninHash: hmac("12345678901", "nin"), farePaidKobo: 1_000_000, paymentMethod: "cash" },
      { tripId: t.id, seatNo: 2, nameEnc: encrypt("Bayo Test"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("2348030000002"), farePaidKobo: 1_000_000, paymentMethod: "online" },
      { tripId: t.id, seatNo: 3, nameEnc: encrypt("No Show"), nokNameEnc: encrypt("Kin"), nokPhoneEnc: encrypt("2348030000003"), farePaidKobo: 1_000_000, boardingStatus: "no_show" },
    ]);
    const r = await closeManifest(t.id, userId);
    expect(r.already).toBe(false);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyManifestPdf(t.id)).toBe(true);
    const again = await closeManifest(t.id, userId);
    expect(again.already).toBe(true);
    expect(again.sha256).toBe(r.sha256);
    const [row] = await db.select().from(schema.trips).where(eq(schema.trips.id, t.id));
    const text = Buffer.from(row.manifestPdf!).toString("latin1");
    expect(text).not.toContain("12345678901"); // NIN masked in the sealed PDF
    expect(row.manifestClosedAt).not.toBeNull();
    // Tamper detection
    await db.update(schema.trips).set({ manifestPdf: await buildManifestPdf(t.id, new Date(0), "someone else") }).where(eq(schema.trips.id, t.id));
    expect(await verifyManifestPdf(t.id)).toBe(false);
    // Fee ledger: 2 fares (no-show excluded), 5% each.
    const shares = await db.select().from(schema.revenueShares).where(eq(schema.revenueShares.tripId, t.id));
    expect(shares.length).toBe(2);
    expect(shares.every((s) => s.feeKobo === 50_000 && s.feeBps === 500)).toBe(true);
    const day = shares[0].serviceDate;
    const out = await runSettlement(day, userId);
    const mine = out.find((s) => s.tenantId === tenantId)!;
    expect(mine.onlineGrossKobo).toBe(1_000_000);
    expect(mine.cashGrossKobo).toBe(1_000_000);
    expect(mine.feeKobo).toBe(100_000);
    expect(mine.netPayoutKobo).toBe(900_000); // online fare minus both fees
    expect(mine.status).toBe("paid"); // mock payout
    expect(mine.payoutRef).toMatch(/^MOCKPAY-/);
    expect((await runSettlement(day, userId)).length).toBe(0); // nothing pending: idempotent
    expect((await ledgerTotals([tenantId])).pending).toBe(0);
  });

  it("books online: seat hold, double-hold blocked, signed webhook confirms once, passenger on the manifest", async () => {
    const { holdSeat, startPayment, handlePaymentWebhook, takenSeats, expireHolds } = await import("@/lib/bookings");
    const t = await trip(tenantId, await veh(tenantId, "P6-B", 4), null, "boarding", undefined, 2_000_000);
    const input = { tripId: t.id, seatNo: 2, name: "Chi Online", phone: "08030000111", nokName: "Kin Online", nokPhone: "08030000112", nin: "" };
    const h = await holdSeat(input);
    expect("ok" in h && h.ok).toBe(true);
    const b = (h as { booking: typeof schema.bookings.$inferSelect }).booking;
    expect(b.amountKobo).toBe(2_000_000);
    expect(await holdSeat({ ...input, phone: "08030000113" })).toMatchObject({ error: expect.stringMatching(/taken/) });
    expect(await takenSeats(t.id)).toContain(2);
    expect(await holdSeat({ ...input, seatNo: 3, nin: "123" })).toMatchObject({ error: expect.stringMatching(/11 digits/) });
    const p = await startPayment(b.reference, "http://x");
    expect(p).toMatchObject({ checkoutUrl: `/pay/mock/${b.reference}`, provider: "mock" });
    // Bad signature is refused before anything is stored.
    const ev = mockEvent(b.reference, b.amountKobo);
    expect((await handlePaymentWebhook("mock", ev.body, new Headers({ "x-paystack-signature": "00" }))).status).toBe(401);
    expect((await db.select().from(schema.payments).where(eq(schema.payments.reference, b.reference))).length).toBe(0);
    // Paystack/Monnify endpoints refuse without keys.
    expect((await handlePaymentWebhook("paystack", ev.body, new Headers({ "x-paystack-signature": ev.signature }))).status).toBe(401);
    const ok = await handlePaymentWebhook("mock", ev.body, new Headers({ "x-paystack-signature": ev.signature }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true });
    const dup = await handlePaymentWebhook("mock", ev.body, new Headers({ "x-paystack-signature": ev.signature }));
    expect(dup.body).toMatchObject({ duplicate: true });
    const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, t.id));
    expect(pax.length).toBe(1);
    expect(pax[0]).toMatchObject({ seatNo: 2, source: "booking", paymentMethod: "online", farePaidKobo: 2_000_000 });
    const [paid] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, b.id));
    expect(paid.status).toBe("paid");
    expect(ticketToken(pax[0].id)).toBeTruthy();
    // Expired hold frees the seat.
    const h2 = await holdSeat({ ...input, seatNo: 3, phone: "08030000114" });
    const b2 = (h2 as { booking: typeof schema.bookings.$inferSelect }).booking;
    await db.update(schema.bookings).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(schema.bookings.id, b2.id));
    expect(await expireHolds()).toBeGreaterThanOrEqual(1);
    expect(await takenSeats(t.id)).not.toContain(3);
  });

  it("imports passengers for open trips only, clerk-scoped, NIN optional and hashed", async () => {
    const { runImport } = await import("@/lib/import");
    const t = await trip(tenantId, await veh(tenantId, "P6-I", 10), null, "boarding");
    const other = await trip(tenant2, await veh(tenant2, "P6-O", 10), null, "boarding");
    const rows = [
      { tripCode: t.code, seat: "1", name: "Imp One", phone: "08030000201", nin: "98765432101", nokName: "Kin", nokPhone: "08030000202", consent: "yes" },
      { tripCode: t.code, seat: "2", name: "Imp Two", phone: "", nin: "", nokName: "Kin", nokPhone: "08030000203", consent: "yes" },
      { tripCode: t.code, seat: "3", name: "No Consent", phone: "", nin: "", nokName: "Kin", nokPhone: "08030000204", consent: "" },
      { tripCode: other.code, seat: "1", name: "Wrong Operator", phone: "", nin: "", nokName: "Kin", nokPhone: "08030000205", consent: "yes" },
      { tripCode: t.code, seat: "4", name: "Bad Nin", phone: "", nin: "123", nokName: "Kin", nokPhone: "08030000206", consent: "yes" },
    ];
    const dry = await runImport("passengers", rows, { actorUserId: userId, tenantIds: [tenantId], dryRun: true });
    expect([dry.created, dry.errors]).toEqual([2, 3]);
    const res = await runImport("passengers", rows, { actorUserId: userId, tenantIds: [tenantId], dryRun: false });
    expect(res.created).toBe(2);
    const again = await runImport("passengers", rows, { actorUserId: userId, tenantIds: [tenantId], dryRun: false });
    expect(again.created).toBe(0);
    expect(again.skipped).toBe(2);
    const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, t.id));
    expect(pax.find((p) => p.seatNo === 1)?.ninHash).toBe(hmac("98765432101", "nin"));
    expect(pax.find((p) => p.seatNo === 2)?.ninEnc).toBeNull();
    expect((await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, other.id))).length).toBe(0);
  });

  it("demo seed refuses without DEMO_ACCOUNT_PASSWORD and is idempotent with it", async () => {
    const { seedDemoAccounts } = await import("@/seed/demo-accounts");
    await expect(seedDemoAccounts({})).rejects.toThrow(/DEMO_ACCOUNT_PASSWORD/);
    await expect(seedDemoAccounts({ DEMO_ACCOUNT_PASSWORD: "short" })).rejects.toThrow(/weak/);
    const env = { DEMO_ACCOUNT_PASSWORD: "unit-test-only-" + Math.random().toString(36).slice(2), DEMO_CANCEL_PIN: "2468", DEMO_DURESS_PIN: "1357" };
    const a = await seedDemoAccounts(env);
    const b = await seedDemoAccounts(env);
    expect(b.trips.boarding).toBe(a.trips.boarding);
    const demo = await db.select().from(schema.users).where(eq(schema.users.isDemo, true));
    expect(demo.length).toBe(26); // + govdriver3, govdriver4, frscliaison
    expect(demo.every((u) => u.email?.endsWith(".sc@collab.name.ng") && !u.mustChangePassword)).toBe(true);
    const { verifyPassword } = await import("@/lib/auth");
    expect(await verifyPassword(demo[0].passwordHash, env.DEMO_ACCOUNT_PASSWORD)).toBe(true);
    const roles = await db.select({ role: schema.memberships.role }).from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId)).where(eq(schema.users.isDemo, true));
    for (const r of ["central_operator", "corridor_admin", "owner_admin", "control_operator", "park_clerk", "park_manager", "driver", "agency_officer", "finance"]) expect(roles.map((x) => x.role)).toContain(r);
    const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, a.trips.boarding));
    expect(t.status).toBe("boarding");
    // The map-demo mover and "Remove demo" never touch the walkthrough tenants.
    const { demoTenantIds, advanceDemo } = await import("@/lib/demo");
    const walk = await db.select({ id: schema.tenants.id }).from(schema.tenants).where(like(schema.tenants.slug, "sc-demo-%"));
    expect(walk.length).toBeGreaterThan(0);
    const ids = await demoTenantIds();
    expect(walk.some((w) => ids.includes(w.id))).toBe(false);
    await db.update(schema.trips).set({ scheduledAt: new Date(Date.now() - 60_000) }).where(eq(schema.trips.id, a.trips.boarding));
    await advanceDemo();
    const [still] = await db.select().from(schema.trips).where(eq(schema.trips.id, a.trips.boarding));
    expect(still.status).toBe("boarding");
  });
});
