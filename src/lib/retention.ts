import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSettings } from "./settings";

/**
 * NDPA retention: drop passenger PII, self-reported travels and old positions after the retention setting
 * (RETENTION_DAYS default 90) unless an incident on the trip is under legal hold.
 * Self-reported travels follow the same period. Confirmed reports linked to a passenger on a legal-hold trip are kept.
 * Driver-message history older than the same period is dropped unless it is tied to a legal-hold incident.
 */
export async function runRetention() {
  const days = (await getSettings()).retentionDays;
  const d = `${days} days`;
  const pax = await db.execute(sql`delete from passengers p using trips t where p.trip_id = t.id and t.status in ('arrived','cancelled')
    and coalesce(t.arrived_at, t.scheduled_at) < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = t.id and i.legal_hold)`);
  const pos = await db.execute(sql`delete from positions p where p.at < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = p.trip_id and i.legal_hold)`);
  const reports = await db.execute(sql`delete from travel_reports r
    where r.created_at < now() - ${d}::interval
    and not exists (
      select 1 from passengers p join trips t on t.id = p.trip_id join incidents i on i.trip_id = t.id
      where p.id = r.passenger_id and i.legal_hold
    )`);
  const msgs = await db.execute(sql`delete from messages m
    where m.created_at < now() - ${d}::interval
    and (m.incident_id is null or not exists (select 1 from incidents i where i.id = m.incident_id and i.legal_hold))`);
  // Online bookings carry the same PII (encrypted name/phone/NIN/next of kin). Payment rows keep amounts and references; raw provider payloads are dropped.
  const bookings = await db.execute(sql`delete from bookings b using trips t where b.trip_id = t.id
    and coalesce(t.arrived_at, t.scheduled_at) < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = t.id and i.legal_hold)`);
  await db.execute(sql`update payments set raw = null where raw is not null and created_at < now() - ${d}::interval`);
  // Sealed manifest PDFs contain passenger names: drop the file, keep the SHA-256 (proof of what was sealed).
  const pdfs = await db.execute(sql`update trips t set manifest_pdf = null where t.manifest_pdf is not null
    and coalesce(t.arrived_at, t.scheduled_at) < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = t.id and i.legal_hold)`);
  await db.execute(sql`delete from otp_codes where expires_at < now() - interval '1 day'`);
  await db.execute(sql`delete from sessions where expires_at < now()`);
  await db.execute(sql`delete from passenger_sessions where expires_at < now()`);
  const n = (x: unknown) => (x as { count?: number } | undefined)?.count ?? 0;
  return { days, passengers: n(pax), positions: n(pos), travelReports: n(reports), messages: n(msgs), bookings: n(bookings), manifestPdfs: n(pdfs) };
}
