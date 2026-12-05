import { createHash, randomBytes } from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, encrypt } from "./crypto";
import { enqueue } from "./sms";
import { audit } from "./audit";
import { nearestTown } from "./towns";
import { notesForFamily } from "./tripNotes";
import type { LngLat } from "./geo";
import { distanceToPath } from "./geo";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const FAMILY_GRACE_MS = 6 * 3_600_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,40}$/;

export const familyUrl = (token: string) => `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/share/${token}`;
export const waMeUrl = (phone: string, text: string) => {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
};

export function defaultExpiry(trip: { arrivedAt?: Date | null; departedAt?: Date | null; scheduledAt: Date }, expectedMs?: number) {
  if (trip.arrivedAt) return new Date(trip.arrivedAt.getTime() + FAMILY_GRACE_MS);
  const base = trip.departedAt ?? trip.scheduledAt;
  return new Date(base.getTime() + (expectedMs ?? 8 * 3_600_000) + FAMILY_GRACE_MS);
}

async function expectedMs(routeId: string) {
  const [r] = await db.select({ m: schema.routes.expectedMinutes }).from(schema.routes).where(eq(schema.routes.id, routeId));
  return (r?.m ?? 8 * 60) * 60_000;
}

/** Creates (or reuses) a live family link for this passenger or, if passengerId is null, the trip. */
export async function ensureFamilyLink(tripId: string, passengerId?: string | null): Promise<{ token: string; url: string; expiresAt: Date; created: boolean }> {
  const [trip] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!trip) throw new Error("Trip not found");
  const exp = defaultExpiry(trip, await expectedMs(trip.routeId));
  const existing = await db.select().from(schema.familyLinks)
    .where(and(eq(schema.familyLinks.tripId, tripId), passengerId ? eq(schema.familyLinks.passengerId, passengerId) : isNull(schema.familyLinks.passengerId), isNull(schema.familyLinks.revokedAt)));
  const live = existing.find((l) => l.expiresAt.getTime() > Date.now());
  if (live?.tokenEnc) {
    const token = decrypt(live.tokenEnc);
    if (token) {
      if (live.expiresAt.getTime() < exp.getTime()) await db.update(schema.familyLinks).set({ expiresAt: exp }).where(eq(schema.familyLinks.id, live.id));
      return { token, url: familyUrl(token), expiresAt: live.expiresAt, created: false };
    }
  }
  if (live) await db.update(schema.familyLinks).set({ revokedAt: new Date() }).where(eq(schema.familyLinks.id, live.id));
  const token = randomBytes(18).toString("base64url");
  await db.insert(schema.familyLinks).values({ tripId, passengerId: passengerId ?? null, tokenHash: sha(token), tokenEnc: encrypt(token), expiresAt: exp });
  return { token, url: familyUrl(token), expiresAt: exp, created: true };
}

export async function expireFamilyLinksForTrip(tripId: string, endedAt = new Date()) {
  const exp = new Date(endedAt.getTime() + FAMILY_GRACE_MS);
  const rows = await db.select({ id: schema.familyLinks.id, expiresAt: schema.familyLinks.expiresAt })
    .from(schema.familyLinks).where(and(eq(schema.familyLinks.tripId, tripId), isNull(schema.familyLinks.revokedAt)));
  for (const r of rows) {
    if (r.expiresAt.getTime() > exp.getTime()) await db.update(schema.familyLinks).set({ expiresAt: exp }).where(eq(schema.familyLinks.id, r.id));
  }
}

export type SafetySendResult = { ok: string; url: string; wa?: string; sent: { sms: boolean; whatsapp: boolean }; error?: string };

/**
 * Sends the no-install safety link to the passenger and next of kin by SMS,
 * and by WhatsApp when Termii WhatsApp is configured. Always returns a wa.me link
 * the clerk can share. Fails closed when SMS is set to Termii but the key is missing.
 */
export async function sendSafetyLink(passengerId: string, ip?: string | null): Promise<SafetySendResult | { error: string }> {
  const [row] = await db.select({ p: schema.passengers, t: schema.trips, r: schema.routes })
    .from(schema.passengers).innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId))
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .where(eq(schema.passengers.id, passengerId));
  if (!row) return { error: "Passenger not found." };
  const link = await ensureFamilyLink(row.t.id, row.p.id);
  const first = decrypt(row.p.nameEnc).split(" ")[0] || "Your relative";
  const body = `Safe Corridor: ${first} is on ${row.t.code} (${row.r.origin} to ${row.r.destination}). Follow live: ${link.url}`;
  const phones: string[] = [];
  const pPhone = decrypt(row.p.phoneEnc);
  const nok = decrypt(row.p.nokPhoneEnc);
  if (pPhone) phones.push(pPhone);
  if (nok && nok !== pPhone) phones.push(nok);
  if (!phones.length) return { error: "No phone on file to send the safety link.", url: link.url } as never;
  const driver = (await import("./settings")).envDefaults().smsDriver;
  if (driver === "termii" && !(process.env.TERMII_API_KEY ?? "").trim()) {
    await audit(null, "safety_link_unsent", "passenger", passengerId, "TERMII_API_KEY missing", ip ?? null);
    return { error: "SMS is not configured, so the safety link was not sent.", url: link.url };
  }
  let sms = false, whatsapp = false;
  for (const to of phones) {
    await enqueue({ to, purpose: "safety_link", body });
    sms = true;
    if ((process.env.TERMII_API_KEY ?? "").trim()) {
      await enqueue({ channel: "whatsapp", to, purpose: "safety_link", body });
      whatsapp = true;
    }
  }
  await audit(null, "safety_link_sent", "passenger", passengerId, `sms=${sms} whatsapp=${whatsapp}`, ip ?? null);
  return { ok: whatsapp ? "Safety link sent by SMS and WhatsApp." : "Safety link sent by SMS.", url: link.url, wa: waMeUrl(phones[0]!, body), sent: { sms, whatsapp } };
}

export async function lookupFamilyLink(token: string) {
  if (!TOKEN_RE.test(token)) return null;
  const [link] = await db.select().from(schema.familyLinks).where(eq(schema.familyLinks.tokenHash, sha(token)));
  if (!link || link.revokedAt || link.expiresAt.getTime() < Date.now()) return null;
  return link;
}

/** Live family view: exact position of this trip's vehicle only, plus trip notes. Never other vehicles. */
export async function familyLiveView(token: string) {
  const link = await lookupFamilyLink(token);
  if (!link) {
    // Backward compatible: private-trip share tokens stored on private_trips.
    const { shareView } = await import("./privateTrips");
    const legacy = await shareView(token);
    return legacy;
  }
  const [row] = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, tenant: schema.tenants.name, group: schema.tenants.groupKind })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(eq(schema.trips.id, link.tripId));
  if (!row) return null;
  const isPrivate = row.t.kind === "private" || row.group === "private";
  let first = "Your relative";
  if (link.passengerId) {
    const [pax] = await db.select({ nameEnc: schema.passengers.nameEnc }).from(schema.passengers)
      .where(and(eq(schema.passengers.id, link.passengerId), eq(schema.passengers.tripId, link.tripId)));
    if (pax) first = decrypt(pax.nameEnc).split(" ")[0] || first;
  } else if (isPrivate) {
    const [pt] = await db.select({ nameEnc: schema.privateTravellers.nameEnc }).from(schema.privateTrips)
      .innerJoin(schema.privateTravellers, eq(schema.privateTravellers.phoneHash, schema.privateTrips.phoneHash))
      .where(eq(schema.privateTrips.tripId, link.tripId));
    if (pt) first = decrypt(pt.nameEnc).split(" ")[0] || first;
  }
  const pos: LngLat | null = row.t.lastLat != null && row.t.lastLon != null ? [row.t.lastLon, row.t.lastLat] : null;
  const town = pos ? nearestTown(pos) : null;
  const progress = pos ? distanceToPath(pos, row.r.path as LngLat[]).progress : 0;
  const [confirmed] = await db.select({ id: schema.incidents.id }).from(schema.incidents)
    .where(and(eq(schema.incidents.tripId, row.t.id), eq(schema.incidents.status, "confirmed")));
  const notes = await notesForFamily(row.t.id);
  const etaAt = new Date((row.t.departedAt ?? row.t.scheduledAt).getTime() + row.r.expectedMinutes * 60_000);
  const hour = 3_600_000;
  return {
    first, origin: row.r.origin, destination: row.r.destination,
    status: row.t.status === "arrived" ? "arrived" as const : row.t.status === "cancelled" ? "cancelled" as const : "on_the_way" as const,
    near: town ? `${town.name}, ${town.state}` : null,
    progress: Math.round(Math.min(1, Math.max(0, progress)) * 20) * 5,
    updatedAt: row.t.lastFixAt?.toISOString() ?? null,
    etaFrom: new Date(Math.floor(etaAt.getTime() / hour) * hour).toISOString(),
    etaTo: new Date(Math.floor(etaAt.getTime() / hour) * hour + hour).toISOString(),
    emergency: !!confirmed,
    live: true as const,
    lon: pos ? pos[0] : null,
    lat: pos ? pos[1] : null,
    heading: row.t.lastHeading ?? null,
    speedKph: row.t.lastSpeedKph ?? null,
    plate: isPrivate ? null : row.plate,
    code: isPrivate ? null : row.t.code,
    operator: isPrivate ? null : row.tenant,
    path: (row.r.path as LngLat[]) ?? [],
    private: isPrivate,
    notes,
    expiresAt: link.expiresAt.toISOString(),
  };
}

export type FamilyLiveView = NonNullable<Awaited<ReturnType<typeof familyLiveView>>>;
