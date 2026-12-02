import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSettings } from "./settings";

/** NDPA retention: drop passenger PII and old positions after the retention setting (RETENTION_DAYS default) unless an incident on the trip is under legal hold. */
export async function runRetention() {
  const days = (await getSettings()).retentionDays;
  const d = `${days} days`;
  const pax = await db.execute(sql`delete from passengers p using trips t where p.trip_id = t.id and t.status in ('arrived','cancelled')
    and coalesce(t.arrived_at, t.scheduled_at) < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = t.id and i.legal_hold)`);
  const pos = await db.execute(sql`delete from positions p where p.at < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = p.trip_id and i.legal_hold)`);
  await db.execute(sql`delete from otp_codes where expires_at < now() - interval '1 day'`);
  await db.execute(sql`delete from sessions where expires_at < now()`);
  return { days, passengers: (pax as unknown as { count?: number }).count ?? 0, positions: (pos as unknown as { count?: number }).count ?? 0 };
}
