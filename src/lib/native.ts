/**
 * Server side of the Android/iOS app: device registry, opt-in Wi-Fi scans, rotating Bluetooth IDs and nearby sightings,
 * and Activity Recognition transitions. Everything needs the matching switch on the single consent screen.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte, gte, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { hmac } from "@/lib/crypto";
import { allowShared } from "@/lib/rateLimit";
import { getConsent } from "@/lib/movement/server";
import { rideDriverState } from "@/lib/rides";

export const WIFI_MAX_SCANS = 4;
export const WIFI_WINDOW_MS = 120_000;
export const WIFI_MAX_APS = 60;
export const BLE_WINDOW_MS = 15 * 60_000;
export const ACTIVITIES = ["in_vehicle", "on_bicycle", "on_foot", "walking", "running", "still"] as const;

/** "AA:BB:CC:dd:ee:ff" → "aabbccddeeff"; null for malformed, all-zero or broadcast addresses. */
export function normBssid(raw: string): string | null {
  const h = String(raw ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (h.length !== 12 || h === "000000000000" || h === "ffffffffffff") return null;
  return h;
}

/** Salted (server key) HMAC of a BSSID, so scans can be compared without storing the hardware address. */
export const hashBssid = (bssid: string) => hmac(bssid, "wifi-bssid").slice(0, 32);

export type WifiScanIn = { at: number; lat?: number | null; lon?: number | null; acc?: number | null; aps: { bssid: string; rssi?: number | null; freq?: number | null; ssid?: string }[] };

/** Stores one scan (at most 4 per 2 minutes per person). The network name (SSID) is dropped here and never saved. */
export async function ingestWifi(userId: string, scan: WifiScanIn): Promise<{ accepted: number; reason?: string }> {
  const c = await getConsent(userId);
  if (!c.location || !c.wifi) return { accepted: 0, reason: "off" };
  const now = Date.now();
  if (scan.at > now + 60_000 || scan.at < now - 6 * 3_600_000) return { accepted: 0, reason: "stale" };
  if (!(await allowShared(`wifi:${userId}`, WIFI_MAX_SCANS, WIFI_WINDOW_MS))) return { accepted: 0, reason: "rate" };
  const seen = new Set<string>();
  const scanId = randomUUID();
  const rows = scan.aps.flatMap((a) => {
    const b = normBssid(a.bssid);
    if (!b || seen.has(b)) return [];
    seen.add(b);
    return [{ userId, scanId, at: new Date(scan.at), lat: scan.lat ?? null, lon: scan.lon ?? null, accuracyM: scan.acc ?? null, bssidHash: hashBssid(b), rssi: a.rssi == null ? null : Math.round(a.rssi), freqMhz: a.freq == null ? null : Math.round(a.freq) }];
  }).sort((x, y) => (y.rssi ?? -200) - (x.rssi ?? -200)).slice(0, WIFI_MAX_APS);
  if (rows.length) await db.insert(schema.wifiScans).values(rows);
  return { accepted: rows.length };
}

/** The Bluetooth IDs to advertise for this window and the next (random, unlinkable without the server). */
export async function bleTokens(userId: string, now = Date.now()): Promise<{ token: string; validFrom: string; validTo: string }[]> {
  const c = await getConsent(userId);
  if (!c.location || !c.nearby) return [];
  const out = [];
  for (const k of [0, 1]) {
    const from = new Date((Math.floor(now / BLE_WINDOW_MS) + k) * BLE_WINDOW_MS);
    const to = new Date(from.getTime() + BLE_WINDOW_MS);
    let [t] = await db.select().from(schema.bleTokens).where(and(eq(schema.bleTokens.userId, userId), eq(schema.bleTokens.validFrom, from)));
    if (!t) [t] = await db.insert(schema.bleTokens).values({ token: randomBytes(8).toString("hex"), userId, validFrom: from, validTo: to }).returning();
    out.push({ token: t.token, validFrom: t.validFrom.toISOString(), validTo: t.validTo.toISOString() });
  }
  return out;
}

export type BleIn = { at: number; lat?: number | null; lon?: number | null; seen: { token: string; rssi?: number | null }[] };

/** Maps seen IDs back to people (valid at that time, not myself), one row per person per upload. */
export async function ingestBle(userId: string, b: BleIn): Promise<{ accepted: number }> {
  const c = await getConsent(userId);
  if (!c.location || !c.nearby) return { accepted: 0 };
  const toks = [...new Set(b.seen.map((s) => s.token.toLowerCase()).filter((t) => /^[0-9a-f]{16}$/.test(t)))].slice(0, 100);
  if (!toks.length) return { accepted: 0 };
  const at = new Date(b.at);
  const slack = 5 * 60_000;
  const hits = await db.select().from(schema.bleTokens).where(and(inArray(schema.bleTokens.token, toks), ne(schema.bleTokens.userId, userId),
    lte(schema.bleTokens.validFrom, new Date(b.at + slack)), gte(schema.bleTokens.validTo, new Date(b.at - slack))));
  const rssiOf = new Map(b.seen.map((s) => [s.token.toLowerCase(), s.rssi ?? null]));
  const byUser = new Map<string, number | null>();
  for (const h of hits) if (!byUser.has(h.userId)) byUser.set(h.userId, rssiOf.get(h.token) ?? null);
  const rows = [...byUser].map(([seenUserId, rssi]) => ({ userId, seenUserId, at, lat: b.lat ?? null, lon: b.lon ?? null, rssi: rssi == null ? null : Math.round(rssi) }));
  if (rows.length) await db.insert(schema.bleSightings).values(rows);
  return { accepted: rows.length };
}

/** People whose phone mine saw over Bluetooth in a window (evidence for "same vehicle"). */
export async function nearbyPeople(userId: string, from: Date, to: Date): Promise<{ userId: string; times: number }[]> {
  const rows = await db.select({ u: schema.bleSightings.seenUserId }).from(schema.bleSightings)
    .where(and(eq(schema.bleSightings.userId, userId), gte(schema.bleSightings.at, from), lte(schema.bleSightings.at, to)));
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.u, (m.get(r.u) ?? 0) + 1);
  return [...m].map(([u, times]) => ({ userId: u, times })).sort((a, b) => b.times - a.times);
}

export async function ingestActivity(userId: string, evs: { at: number; activity: string; entering?: boolean }[]): Promise<{ accepted: number }> {
  const c = await getConsent(userId);
  if (!c.location || !c.motion) return { accepted: 0 };
  const now = Date.now();
  const rows = evs.filter((e) => (ACTIVITIES as readonly string[]).includes(e.activity) && e.at <= now + 60_000 && e.at >= now - 24 * 3_600_000)
    .slice(0, 50).map((e) => ({ userId, at: new Date(e.at), activity: e.activity, entering: e.entering ?? true }));
  if (rows.length) await db.insert(schema.activityEvents).values(rows);
  return { accepted: rows.length };
}

/** Registers or refreshes this phone, then tells the app what to run (tracking, Wi-Fi, Bluetooth, ride ringing). */
export async function nativeConfig(userId: string, dev: { installId: string; platform: string; appVersion?: string | null; model?: string | null }) {
  await db.insert(schema.nativeDevices).values({ userId, installId: dev.installId, platform: dev.platform, appVersion: dev.appVersion ?? null, model: dev.model ?? null })
    .onConflictDoUpdate({ target: [schema.nativeDevices.userId, schema.nativeDevices.installId], set: { platform: dev.platform, appVersion: dev.appVersion ?? null, model: dev.model ?? null, lastSeenAt: new Date() } });
  const [c, ride] = await Promise.all([getConsent(userId), rideDriverState(userId)]);
  return {
    location: c.location, motion: c.motion, wifi: c.location && c.wifi && dev.platform === "android", nearby: c.location && c.nearby,
    rideAvailable: !!ride?.available,
    wifiLimit: { scans: WIFI_MAX_SCANS, windowMs: WIFI_WINDOW_MS },
    bleWindowMs: BLE_WINDOW_MS,
  };
}

/** Recent devices (for tests and the account page). */
export async function myDevices(userId: string) {
  return db.select().from(schema.nativeDevices).where(and(eq(schema.nativeDevices.userId, userId), gt(schema.nativeDevices.lastSeenAt, new Date(Date.now() - 90 * 86_400_000))));
}
