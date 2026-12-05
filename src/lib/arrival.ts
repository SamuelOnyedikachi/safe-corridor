import { and, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "./auth";
import { haversineM } from "./geo";
import { checkTicketToken } from "./crypto";
import { appendEvent, raiseIncident } from "./incidents";
import { getSettings } from "./settings";
import { isClerkFor, tenantIdsWith } from "./permissions";
import { audit } from "./audit";

/** Destination park for a trip: the trip's own, else the route's. */
export async function destParkFor(t: { destParkId: string | null; routeId: string }) {
  let id = t.destParkId;
  if (!id) { const [r] = await db.select({ d: schema.routes.destParkId }).from(schema.routes).where(eq(schema.routes.id, t.routeId)); id = r?.d ?? null; }
  if (!id) return null;
  const [p] = await db.select().from(schema.parks).where(eq(schema.parks.id, id));
  return p ?? null;
}

export const insidePark = (lon: number, lat: number, park: { lon: number; lat: number; radiusM: number }) => haversineM([lon, lat], [park.lon, park.lat]) <= Math.max(park.radiusM, 150);

/** Geofence arrival: a departed trip whose fix lands inside the destination park's radius is marked arrived automatically. */
export async function checkArrival(tripId: string, lon: number, lat: number) {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t || t.status !== "departed") return false;
  const park = await destParkFor(t);
  if (!park || !insidePark(lon, lat, park)) return false;
  const r = await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "geofence" }).where(and(eq(schema.trips.id, tripId), eq(schema.trips.status, "departed"))).returning({ id: schema.trips.id });
  if (!r.length) return false;
  await audit(null, "trip_arrive_geofence", "trip", tripId, park.name, null);
  const open = await db.select({ id: schema.incidents.id }).from(schema.incidents).where(and(eq(schema.incidents.tripId, tripId), inArray(schema.incidents.status, ["open", "acknowledged"])));
  for (const i of open) await appendEvent(i.id, "note", null, `Vehicle entered ${park.name} (geofence arrival).`);
  const { publishLive } = await import("./bus");
  await publishLive("trip", { tripId });
  const { expireFamilyLinksForTrip } = await import("./familyLinks");
  await expireFamilyLinksForTrip(tripId);
  return true;
}

/** Staff arrival from the destination park app (managers of the destination park, or the operator's own staff). */
export async function markArrivedByStaff(v: Viewer, tripId: string, ip?: string | null) {
  const [t] = await db.select().from(schema.trips).where(eq(schema.trips.id, tripId));
  if (!t) return { error: "Trip not found." };
  if (!(await canScanOut(v, t))) return { error: "This trip is not heading to your park." };
  if (t.status !== "departed") return { error: "This trip is not on the way." };
  const r = await db.update(schema.trips).set({ status: "arrived", arrivedAt: new Date(), arrivedBy: "staff" }).where(and(eq(schema.trips.id, tripId), eq(schema.trips.status, "departed"))).returning({ id: schema.trips.id });
  if (!r.length) return { error: "Already marked." };
  await audit(v.user.id, "trip_arrive", "trip", tripId, "destination park", ip ?? null);
  const open = await db.select({ id: schema.incidents.id }).from(schema.incidents).where(and(eq(schema.incidents.tripId, tripId), inArray(schema.incidents.status, ["open", "acknowledged"])));
  for (const i of open) await appendEvent(i.id, "note", v.user.id, "Trip marked arrived at the destination park.");
  const { publishLive } = await import("./bus");
  await publishLive("trip", { tripId });
  const { expireFamilyLinksForTrip } = await import("./familyLinks");
  await expireFamilyLinksForTrip(tripId);
  return { ok: "Marked arrived.", tripId };
}

/** Who may scan passengers out at the destination: the destination park's managers, or the operator's own staff. */
export async function canScanOut(v: Viewer, t: { tenantId: string; destParkId: string | null; routeId: string }) {
  if (v.isSuperAdmin || isClerkFor(v, t.tenantId) || tenantIdsWith(v, ["owner_admin", "control_operator"]).includes(t.tenantId)) return true;
  const park = await destParkFor(t);
  return !!park?.authorityTenantId && tenantIdsWith(v, ["park_manager"]).includes(park.authorityTenantId);
}

/** Parses a scanned ticket: a full ticket URL (/ticket/<id>?t=<token>) or "<id>.<token>". */
export function parseTicketScan(raw: string): { pid: string; token: string } | null {
  const s = raw.trim();
  const m = s.match(/ticket\/([0-9a-f-]{36})\?(?:.*&)?t=([A-Za-z0-9_-]{10,64})/i) ?? s.match(/^([0-9a-f-]{36})[.:]([A-Za-z0-9_-]{10,64})$/i);
  return m ? { pid: m[1].toLowerCase(), token: m[2] } : null;
}

export async function scanTicket(v: Viewer, raw: string, mode: "board" | "disembark", ip?: string | null) {
  const parsed = parseTicketScan(raw);
  if (!parsed || !checkTicketToken(parsed.pid, parsed.token)) return { error: "Not a valid Safe Corridor ticket." };
  const [row] = await db.select({ p: schema.passengers, t: schema.trips }).from(schema.passengers).innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).where(eq(schema.passengers.id, parsed.pid));
  if (!row) return { error: "Ticket not found." };
  const { p, t } = row;
  if (mode === "board") {
    if (!isClerkFor(v, t.tenantId)) return { error: "This ticket is for another operator." };
    if (t.manifestClosedAt || !["scheduled", "boarding"].includes(t.status)) return { error: "This trip's manifest is already closed." };
    await db.update(schema.passengers).set({ boardingStatus: "boarded", boardedAt: new Date() }).where(eq(schema.passengers.id, p.id));
    await audit(v.user.id, "ticket_scan_board", "passenger", p.id, t.code, ip);
    return { ok: `Seat ${p.seatNo} boarded on ${t.code}.`, tripId: t.id, seat: p.seatNo };
  }
  if (!(await canScanOut(v, t))) return { error: "You cannot scan passengers out for this trip." };
  if (!["departed", "arrived"].includes(t.status)) return { error: "This trip has not departed." };
  if (p.disembarkedAt) return { ok: `Seat ${p.seatNo} was already scanned out.`, tripId: t.id, seat: p.seatNo };
  await db.update(schema.passengers).set({ disembarkedAt: new Date() }).where(eq(schema.passengers.id, p.id));
  await audit(v.user.id, "ticket_scan_out", "passenger", p.id, t.code, ip);
  return { ok: `Seat ${p.seatNo} scanned out of ${t.code}.`, tripId: t.id, seat: p.seatNo };
}

/**
 * Worker: passengers not scanned out within N minutes of arrival raise one missing_passenger incident per trip.
 * Runs only where scan-out is in use (the destination park has a park authority, or someone on the trip was scanned out),
 * so operators that do not scan out at destinations get no false alarms.
 */
export async function runMissingPassengers(now = new Date()) {
  const { missingAfterMin } = await getSettings();
  const due = await db.select().from(schema.trips).where(and(eq(schema.trips.status, "arrived"), isNull(schema.trips.missingCheckedAt), lt(schema.trips.arrivedAt, new Date(now.getTime() - missingAfterMin * 60_000))));
  let n = 0;
  for (const t of due) {
    await db.update(schema.trips).set({ missingCheckedAt: now }).where(eq(schema.trips.id, t.id));
    const park = await destParkFor(t);
    const pax = await db.select().from(schema.passengers).where(and(eq(schema.passengers.tripId, t.id), ne(schema.passengers.boardingStatus, "no_show")));
    const scanning = !!park?.authorityTenantId || pax.some((p) => p.disembarkedAt);
    if (!scanning) continue;
    const missing = pax.filter((p) => !p.disembarkedAt);
    if (!missing.length) continue;
    const r = await raiseIncident({ tripId: t.id, vehicleId: t.vehicleId, tenantId: t.tenantId, trigger: "missing_passenger", lat: park?.lat ?? t.lastLat, lon: park?.lon ?? t.lastLon, silent: false,
      data: { seats: missing.map((p) => p.seatNo), afterMinutes: missingAfterMin, park: park?.name ?? null } });
    if (r.created) n++;
  }
  return n;
}

