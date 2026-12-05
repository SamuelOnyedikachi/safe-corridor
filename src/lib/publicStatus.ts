import { db, schema } from "@/db";
import { and, desc, eq, lte } from "drizzle-orm";
import { nearestTown } from "./towns";
import { envDefaults, getSettings } from "./settings";

/** Env default for the public delay (blank or invalid falls back to 30). The live value comes from publicDelay(). */
export function publicDelayMinutes(): number { return envDefaults().publicDelayMin; }
/** Minutes the public map lags behind: the super admin's setting, else PUBLIC_DELAY_MINUTES, else 30. */
export async function publicDelay(): Promise<number> { return (await getSettings()).publicDelayMin; }

const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" }).format(d);
const hourFloor = (d: Date) => { const x = new Date(d); x.setMinutes(0, 0, 0); return x; };

/** Coarse, delayed status. Never returns coordinates, plates or names. */
export async function publicTripStatus(code: string, now = new Date()) {
  const [row] = await db.select({ t: schema.trips, r: schema.routes, tenant: schema.tenants.name, group: schema.tenants.groupKind }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(eq(schema.trips.code, code.toUpperCase().trim()));
  // A private traveller's trip is never looked up by code; family use the traveller's own share link (/share/<token>).
  // Government convoys are never public either.
  if (!row || row.t.kind === "private" || row.group === "government") return null;
  const { t, r } = row;
  const PUBLIC_DELAY_MIN = await publicDelay();
  const seats = await db.select({ id: schema.passengers.id }).from(schema.passengers).where(eq(schema.passengers.tripId, t.id));
  const base = { code: t.code, operator: row.tenant, origin: r.origin, destination: r.destination, seatsFilled: seats.length };
  if (t.status === "cancelled") return { ...base, headline: "Trip cancelled", detail: null as string | null, eta: null as string | null };
  if (t.status === "arrived") return { ...base, headline: `Arrived in ${r.destination}`, detail: null, eta: null };
  if (t.status !== "departed" || !t.departedAt) return { ...base, headline: `Scheduled to depart ${r.origin} at ${fmt(t.scheduledAt)}`, detail: null, eta: null };
  const etaAt = new Date(t.departedAt.getTime() + r.expectedMinutes * 60_000);
  const etaFrom = hourFloor(etaAt), etaTo = new Date(etaFrom.getTime() + 3_600_000);
  const eta = `${fmt(etaFrom)}–${fmt(etaTo)}`;
  const cutoff = new Date(now.getTime() - PUBLIC_DELAY_MIN * 60_000);
  if (t.departedAt > cutoff) return { ...base, headline: `Departed ${r.origin}`, detail: `Position shown ${PUBLIC_DELAY_MIN} minutes after departure`, eta };
  const [p] = await db.select().from(schema.positions).where(and(eq(schema.positions.tripId, t.id), lte(schema.positions.at, cutoff))).orderBy(desc(schema.positions.at)).limit(1);
  if (!p) return { ...base, headline: `Departed ${r.origin}`, detail: null, eta };
  const town = nearestTown([p.lon, p.lat]);
  return { ...base, headline: `Near ${town.name} area, ${town.state}`, detail: `As of ${fmt(p.at)} (delayed ${PUBLIC_DELAY_MIN} min)`, eta };
}
