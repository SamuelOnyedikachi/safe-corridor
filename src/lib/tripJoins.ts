/**
 * Passengers' own phones on public and private trips.
 *  offered  → their phone is on the manifest; they were told once ("You're on SC-xxxx. Join trip?").
 *  pending  → they tapped Join within ~150 m of the vehicle or its park. Not shown on maps, counts or alerts.
 *  on_board → the phone moved with the vehicle for ~2 km (tap), or did so without a tap (auto, unconfirmed).
 *  expired / left → no co-movement within ~20 min of departure, split off early, or they left.
 * The agent's or park's check-in stays the official boarded record; a join only adds the phone for live safety.
 */
import { and, asc, eq, gte, inArray, lte, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, hmac } from "./crypto";
import { haversineM, type LngLat } from "./geo";
import { notify } from "./notifications";
import { audit } from "./audit";

export const JOIN_NEAR_M = 150;
export const ONBOARD_M = 2000;
export const PENDING_EXPIRE_MS = 20 * 60_000;
const PAIR_S = 45, PAIR_M = 120, SPLIT_M = 500;
const OPEN = ["scheduled", "boarding", "departed"];
type Pt = { at: number; lat: number; lon: number };

/** Hashes the account phone the same way manifests store it. */
async function phoneHashes(userId: string): Promise<string[]> {
  const [u] = await db.select({ phone: schema.users.phone }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u?.phone) return [];
  const raw = u.phone.trim();
  return [...new Set([raw, raw.replace(/^\+/, ""), raw.startsWith("+") ? raw : `+${raw}`].map((p) => hmac(p, "phone")))];
}

/** Metres the phone travelled while within ~120 m of the vehicle at the same moment, and whether it has split away. */
export function coMovement(phone: Pt[], vehicle: Pt[]): { metres: number; split: boolean; paired: number } {
  const P = [...phone].sort((a, b) => a.at - b.at), V = [...vehicle].sort((a, b) => a.at - b.at);
  if (!P.length || !V.length) return { metres: 0, split: false, paired: 0 };
  let j = 0, metres = 0, paired = 0, prev: Pt | null = null, far = 0, split = false;
  for (const p of P) {
    while (j + 1 < V.length && Math.abs(V[j + 1].at - p.at) <= Math.abs(V[j].at - p.at)) j++;
    const v = V[j];
    if (Math.abs(v.at - p.at) > PAIR_S * 1000) { prev = null; continue; }
    const d = haversineM([p.lon, p.lat], [v.lon, v.lat]);
    if (d <= PAIR_M) {
      paired++; far = 0;
      if (prev && p.at - prev.at <= 5 * 60_000) metres += haversineM([prev.lon, prev.lat], [p.lon, p.lat]);
      prev = p;
    } else {
      prev = null;
      if (d > SPLIT_M && metres > 0) { far++; if (far >= 3) split = true; }
    }
  }
  return { metres: Math.round(metres), split, paired };
}

/** Trips (open, not convoys) whose manifest has my phone, with my join state. */
export async function myJoinOffers(userId: string) {
  const hashes = await phoneHashes(userId);
  if (!hashes.length) return [];
  const rows = await db.select({ pid: schema.passengers.id, t: schema.trips, origin: schema.routes.origin, destination: schema.routes.destination, plate: schema.vehicles.plate })
    .from(schema.passengers).innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId))
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(inArray(schema.passengers.phoneHash, hashes), inArray(schema.trips.status, OPEN as never)));
  const trips = rows.filter((r) => !r.t.convoyId && r.t.kind !== "cab");
  if (!trips.length) return [];
  const joins = await db.select().from(schema.tripJoins).where(and(eq(schema.tripJoins.userId, userId), inArray(schema.tripJoins.tripId, trips.map((r) => r.t.id))));
  const by = new Map(joins.map((j) => [j.tripId, j]));
  return trips.map((r) => {
    const j = by.get(r.t.id);
    return { tripId: r.t.id, passengerId: r.pid, code: r.t.code, origin: r.origin, destination: r.destination, plate: r.plate, tripStatus: r.t.status, private: r.t.kind === "private",
      join: j ? { id: j.id, status: j.status, source: j.source, confirmed: j.confirmed, coMovedM: j.coMovedM } : null };
  }).filter((o) => !o.join || ["offered", "pending", "on_board"].includes(o.join.status));
}

/** Tells account holders once when a manifest has their phone (called after passengers are added). */
export async function notifyManifestJoins(tripId: string) {
  const [t] = await db.select({ t: schema.trips, origin: schema.routes.origin, destination: schema.routes.destination }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(eq(schema.trips.id, tripId));
  if (!t || t.t.convoyId || t.t.kind === "cab" || !OPEN.includes(t.t.status)) return 0;
  const pax = await db.select({ id: schema.passengers.id, enc: schema.passengers.phoneEnc }).from(schema.passengers).where(eq(schema.passengers.tripId, tripId));
  let n = 0;
  for (const p of pax) {
    if (!p.enc) continue;
    let phone = "";
    try { phone = decrypt(p.enc).replace(/\D/g, ""); } catch { continue; }
    if (phone.length < 10) continue;
    const local = phone.startsWith("234") ? phone.slice(3) : phone.replace(/^0/, "");
    const variants = [`+234${local}`, `234${local}`, `0${local}`];
    const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.phone, variants), eq(schema.users.status, "active")));
    if (!u) continue;
    const ins = await db.insert(schema.tripJoins).values({ tripId, userId: u.id, passengerId: p.id, status: "offered", source: "manifest", notifiedAt: new Date() }).onConflictDoNothing().returning();
    if (!ins.length) continue;
    n++;
    await notify(u.id, `You're on ${t.t.code}`, `${t.origin} to ${t.destination}. Join the trip when you're at the bus.`, { href: "/app/passenger", kind: "trip_join" }).catch(() => null);
  }
  return n;
}

/** Where the vehicle is now (fresh fix) and its origin park, for the ~150 m check. */
async function joinAnchors(tripId: string) {
  const [r] = await db.select({ t: schema.trips, parkLat: schema.parks.lat, parkLon: schema.parks.lon }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).leftJoin(schema.parks, eq(schema.parks.id, schema.routes.originParkId))
    .where(eq(schema.trips.id, tripId));
  if (!r) return null;
  const pts: LngLat[] = [];
  if (r.t.lastLat != null && r.t.lastLon != null && r.t.lastFixAt && Date.now() - r.t.lastFixAt.getTime() < 10 * 60_000) pts.push([r.t.lastLon, r.t.lastLat]);
  if (r.parkLat != null && r.parkLon != null && r.t.status !== "departed") pts.push([r.parkLon, r.parkLat]);
  return { trip: r.t, pts };
}

/** One tap: only near the bus or its park, and only for a trip whose manifest has my phone. Starts as pending. */
export async function requestJoin(userId: string, tripId: string, at: { lat: number; lon: number } | null, ip?: string | null): Promise<{ ok: string; status: string } | { error: string }> {
  const offer = (await myJoinOffers(userId)).find((o) => o.tripId === tripId);
  if (!offer) return { error: "Your phone number is not on this trip's manifest." };
  if (offer.join && ["pending", "on_board"].includes(offer.join.status)) return { ok: offer.join.status === "on_board" ? "You're on board." : "Pending. It confirms once the bus moves with you.", status: offer.join.status };
  if (!at) return { error: "Turn on location to join." };
  const a = await joinAnchors(tripId);
  if (!a || !a.pts.some((p) => haversineM(p, [at.lon, at.lat]) <= JOIN_NEAR_M)) return { error: "Join when you're at the bus." };
  const vals = { status: "pending", source: "tap", passengerId: offer.passengerId, joinedLat: at.lat, joinedLon: at.lon, coMovedM: 0, track: [{ at: Date.now(), lat: at.lat, lon: at.lon }], endedAt: null, endReason: null, createdAt: new Date() };
  await db.insert(schema.tripJoins).values({ tripId, userId, ...vals }).onConflictDoUpdate({ target: [schema.tripJoins.tripId, schema.tripJoins.userId], set: vals });
  await audit(userId, "trip_join_tap", "trip", tripId, null, ip ?? null);
  return { ok: "Pending. It confirms once the bus moves with you.", status: "pending" };
}

/** Positions sent while the join card is open (kept on the join, last 60). */
export async function joinPing(userId: string, tripId: string, p: { lat: number; lon: number }) {
  const [j] = await db.select().from(schema.tripJoins).where(and(eq(schema.tripJoins.tripId, tripId), eq(schema.tripJoins.userId, userId)));
  if (!j || !["pending", "on_board"].includes(j.status)) return null;
  const track = [...(j.track ?? []), { at: Date.now(), lat: p.lat, lon: p.lon }].slice(-60);
  await db.update(schema.tripJoins).set({ track }).where(eq(schema.tripJoins.id, j.id));
  return verifyJoins(userId);
}

async function phonePoints(userId: string, since: Date, extra: Pt[]): Promise<Pt[]> {
  const rows = await db.select({ at: schema.movementPoints.at, lat: schema.movementPoints.lat, lon: schema.movementPoints.lon }).from(schema.movementPoints)
    .where(and(eq(schema.movementPoints.userId, userId), gte(schema.movementPoints.at, since))).orderBy(asc(schema.movementPoints.at)).limit(2000);
  return [...rows.map((r) => ({ at: r.at.getTime(), lat: r.lat, lon: r.lon })), ...extra.filter((e) => e.at >= since.getTime())];
}

async function vehiclePoints(tripId: string, since: Date): Promise<Pt[]> {
  const rows = await db.select({ at: schema.positions.at, lat: schema.positions.lat, lon: schema.positions.lon }).from(schema.positions)
    .where(and(eq(schema.positions.tripId, tripId), gte(schema.positions.at, since), lte(schema.positions.at, new Date(Date.now() + 60_000)))).orderBy(asc(schema.positions.at)).limit(4000);
  return rows.map((r) => ({ at: r.at.getTime(), lat: r.lat, lon: r.lon }));
}

/**
 * Re-checks my pending and auto-linked joins against the vehicle track, and links trips I am moving with (auto, unconfirmed)
 * when the manifest has my phone. Called when phone positions arrive.
 */
export async function verifyJoins(userId: string, now = Date.now()) {
  const offers = await myJoinOffers(userId);
  const out: { tripId: string; status: string }[] = [];
  for (const o of offers) {
    if (o.tripStatus !== "departed" && !(o.join && o.join.status === "pending")) continue;
    const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, o.tripId));
    const [j] = o.join ? await db.select().from(schema.tripJoins).where(eq(schema.tripJoins.id, o.join.id)) : [undefined];
    const since = new Date(Math.max(j && j.status === "pending" ? j.createdAt.getTime() - 5 * 60_000 : 0, t.departedAt ? t.departedAt.getTime() - 10 * 60_000 : now - 6 * 3_600_000));
    const mv = coMovement(await phonePoints(userId, since, j?.track ?? []), await vehiclePoints(t.id, since));
    if (j?.status === "pending") {
      const started = Math.max(j.createdAt.getTime(), t.departedAt?.getTime() ?? Infinity);
      if (mv.metres >= ONBOARD_M) {
        await db.update(schema.tripJoins).set({ status: "on_board", coMovedM: mv.metres, onBoardAt: new Date(now), confirmed: true, checkedAt: new Date(now) }).where(eq(schema.tripJoins.id, j.id));
        out.push({ tripId: t.id, status: "on_board" });
      } else if (mv.split || (Number.isFinite(started) && now - started > PENDING_EXPIRE_MS)) {
        await db.update(schema.tripJoins).set({ status: "expired", endedAt: new Date(now), endReason: mv.split ? "split" : "no_co_movement", coMovedM: mv.metres, checkedAt: new Date(now) }).where(eq(schema.tripJoins.id, j.id));
        out.push({ tripId: t.id, status: "expired" });
      } else await db.update(schema.tripJoins).set({ coMovedM: mv.metres, checkedAt: new Date(now) }).where(eq(schema.tripJoins.id, j.id));
    } else if (j?.status === "on_board") {
      if (!j.confirmed && mv.split) { await db.update(schema.tripJoins).set({ status: "left", endedAt: new Date(now), endReason: "split" }).where(eq(schema.tripJoins.id, j.id)); out.push({ tripId: t.id, status: "left" }); }
    } else if (t.status === "departed" && mv.metres >= ONBOARD_M) {
      // Moving with the bus without a tap: link it, unconfirmed.
      const vals = { status: "on_board", source: "auto", confirmed: false, passengerId: o.passengerId, coMovedM: mv.metres, onBoardAt: new Date(now), checkedAt: new Date(now) };
      await db.insert(schema.tripJoins).values({ tripId: t.id, userId, ...vals }).onConflictDoUpdate({ target: [schema.tripJoins.tripId, schema.tripJoins.userId], set: vals });
      await notify(userId, `Linked to ${t.code}`, `You seem to be on ${o.origin} to ${o.destination}. Confirm or leave in the app.`, { href: "/app/passenger", kind: "trip_join" }).catch(() => null);
      out.push({ tripId: t.id, status: "on_board" });
    }
  }
  return out;
}

export async function confirmJoin(userId: string, tripId: string) {
  const r = await db.update(schema.tripJoins).set({ confirmed: true }).where(and(eq(schema.tripJoins.tripId, tripId), eq(schema.tripJoins.userId, userId), eq(schema.tripJoins.status, "on_board"))).returning();
  return r.length ? { ok: "Confirmed." } : { error: "Nothing to confirm." };
}

export async function leaveJoin(userId: string, tripId: string) {
  const r = await db.update(schema.tripJoins).set({ status: "left", endedAt: new Date(), endReason: "left" })
    .where(and(eq(schema.tripJoins.tripId, tripId), eq(schema.tripJoins.userId, userId), or(eq(schema.tripJoins.status, "pending"), eq(schema.tripJoins.status, "on_board"), eq(schema.tripJoins.status, "offered")))).returning();
  return r.length ? { ok: "You left this trip." } : { error: "Nothing to leave." };
}

/** Linked phones per trip (on board only; pending, offered and expired never count). */
export async function onBoardPhones(tripIds: string[]) {
  if (!tripIds.length) return new Map<string, number>();
  const rows = await db.select({ tripId: schema.tripJoins.tripId }).from(schema.tripJoins).where(and(inArray(schema.tripJoins.tripId, tripIds), eq(schema.tripJoins.status, "on_board")));
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.tripId, (m.get(r.tripId) ?? 0) + 1);
  return m;
}
