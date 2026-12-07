import { createHash, randomBytes } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { decrypt, encrypt, hmac } from "./crypto";
import { normalizeNgPhone } from "./phone";
import { audit } from "./audit";
import { ensureFamilyLink, familyUrl } from "./familyLinks";
import { addTripNote } from "./tripNotes";
import { haversineM } from "./geo";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const JOIN_PIN_MS = 10 * 60_000;
const normPlate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function newJoinPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}


/** Returns a live PIN and the stable in-vehicle QR. Rotates the PIN when it has expired, or when force is set. */
export async function issueJoinCredentials(tripId: string, force = false): Promise<{ pin: string; qrUrl: string; expiresAt: Date } | { error: string }> {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  if (!["scheduled", "boarding", "departed"].includes(t.status)) return { error: "This trip is not open for walk-on join." };
  const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
  let qrToken = t.joinQrTokenEnc ? decrypt(t.joinQrTokenEnc) : "";
  if (!qrToken) {
    qrToken = randomBytes(18).toString("base64url");
    await db.update(schema.trips).set({ joinQrTokenHash: sha(qrToken), joinQrTokenEnc: encrypt(qrToken) }).where(eq(schema.trips.id, tripId));
  }
  const expired = !t.joinPinHash || !t.joinPinExpiresAt || t.joinPinExpiresAt.getTime() < Date.now();
  const pin = (force || expired) ? newJoinPin() : "";
  const expiresAt = (force || expired) ? new Date(Date.now() + JOIN_PIN_MS) : t.joinPinExpiresAt!;
  if (force || expired) await db.update(schema.trips).set({ joinPinHash: sha(pin), joinPinEnc: encrypt(pin), joinPinExpiresAt: expiresAt }).where(eq(schema.trips.id, tripId));
  const shown = pin || (t.joinPinEnc ? decrypt(t.joinPinEnc) : "••••");
  return { pin: shown, qrUrl: `${base}/join/q/${qrToken}`, expiresAt };
}

export const currentJoinPin = (tripId: string) => issueJoinCredentials(tripId, false);
export const rotateJoinPin = (tripId: string) => issueJoinCredentials(tripId, true);

export type WalkonInput = { name: string; phone: string; nokName: string; nokPhone: string; nokRelationship?: string | null; at?: { lat: number; lon: number } | null; userId?: string | null };
/** Private cars: a companion joins only within this distance of the car's live position. */
export const WALKON_NEAR_M = 150;

export async function joinByQr(token: string, input: WalkonInput, ip?: string | null) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return { error: "That join code is not valid." };
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.joinQrTokenHash, sha(token)));
  if (!t) return { error: "That join code is not valid." };
  return walkOn(t.id, input, "qr", ip);
}

export async function joinByPlatePin(plate: string, pin: string, input: WalkonInput, ip?: string | null) {
  const p = normPlate(plate);
  const code = String(pin).replace(/\D/g, "");
  if (p.length < 5 || code.length !== 4) return { error: "Enter the vehicle plate and the 4-digit driver PIN." };
  const rows = await db.select({ t: schema.trips, plate: schema.vehicles.plate }).from(schema.trips)
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(eq(schema.trips.joinPinHash, sha(code)), sql`${schema.trips.joinPinExpiresAt} > now()`));
  const hit = rows.find((r) => normPlate(r.plate) === p);
  if (!hit) return { error: "That plate and PIN do not match a live trip. Ask the driver for a new PIN." };
  return walkOn(hit.t.id, input, "pin", ip);
}

async function walkOn(tripId: string, input: WalkonInput, how: "qr" | "pin", ip?: string | null) {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t || !["boarding", "departed"].includes(t.status)) return { error: "This trip is not open to walk-on passengers." };
  if (t.convoyId) return { error: "This trip is not open to walk-on passengers." };
  if (t.kind === "private") {
    // Same check as the one-tap join: you must be at the car (its live position from the traveller's phone).
    const fresh = t.lastLat != null && t.lastLon != null && t.lastFixAt && Date.now() - t.lastFixAt.getTime() < 10 * 60_000;
    if (!input.at || !fresh || haversineM([t.lastLon!, t.lastLat!], [input.at.lon, input.at.lat]) > WALKON_NEAR_M) return { error: "Join when you're at the car, with location on." };
  }
  const name = input.name.trim();
  if (name.length < 2) return { error: "Give your full name." };
  const phone = normalizeNgPhone(input.phone);
  if (!phone) return { error: "Give a valid Nigerian phone number." };
  const nok = normalizeNgPhone(input.nokPhone);
  if (!nok) return { error: "Give a valid next-of-kin phone number." };
  if (nok === phone) return { error: "Next of kin must be a different phone." };
  if (input.nokName.trim().length < 2) return { error: "Give the next of kin's name." };
  const [veh] = await db.select({ seats: schema.vehicles.seats }).from(schema.vehicles).where(eq(schema.vehicles.id, t.vehicleId));
  const taken = await db.select({ s: schema.passengers.seatNo }).from(schema.passengers).where(eq(schema.passengers.tripId, tripId));
  const used = new Set(taken.map((x) => x.s));
  let seat = 0;
  for (let i = 1; i <= (veh?.seats ?? 80); i++) if (!used.has(i)) { seat = i; break; }
  if (!seat) return { error: "This vehicle looks full. Ask the clerk at the park." };
  try {
    const [p] = await db.insert(schema.passengers).values({
      tripId, seatNo: seat, nameEnc: encrypt(name), phoneEnc: encrypt(phone), phoneHash: hmac(phone, "phone"),
      nokNameEnc: encrypt(input.nokName.trim()), nokPhoneEnc: encrypt(nok), nokRelationship: input.nokRelationship?.trim() || null,
      boardingStatus: "boarded", boardedAt: new Date(), source: "walkon", verificationLevel: 0,
    }).returning({ id: schema.passengers.id });
    await audit(input.userId ?? null, "walkon_join", "passenger", p.id, how, ip ?? null);
    // Signed in: the phone is linked as pending and confirms once it moves with the vehicle (~2 km), like a one-tap join.
    if (input.userId) await db.insert(schema.tripJoins).values({ tripId, userId: input.userId, passengerId: p.id, status: "pending", source: "walkon", joinedLat: input.at?.lat ?? null, joinedLon: input.at?.lon ?? null, track: input.at ? [{ at: Date.now(), lat: input.at.lat, lon: input.at.lon }] : [] }).onConflictDoNothing();
    const link = await ensureFamilyLink(tripId, p.id);
    await addTripNote(tripId, "A walk-on passenger joined the trip.", "note", { label: "System" }).catch(() => null);
    return { ok: "You have joined this trip. Share the safety link with your family.", passengerId: p.id, seat, url: link.url, token: link.token };
  } catch {
    return { error: "Could not add you to this trip. Try again." };
  }
}

export { familyUrl };
