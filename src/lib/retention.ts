import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSettings } from "./settings";

/**
 * NDPA retention: drop passenger PII, self-reported travels and old positions after the retention setting
 * (RETENTION_DAYS default 90) unless an incident on the trip is under legal hold.
 * Self-reported travels follow the same period. Confirmed reports linked to a passenger on a legal-hold trip are kept.
 * Driver-message history older than the same period is dropped unless it is tied to a legal-hold incident.
 * Map replay can only go back as far as positions are kept (the same period).
 */
export async function runRetention() {
  const st = await getSettings();
  const days = st.retentionDays;
  const d = `${days} days`;
  // Everyday movement (opt-in): raw points and rides go after movementRetentionDays (default 30). A ride with an open
  // lost-item report is kept until that report is older than the main period; the 72 h lost-item window is always covered (min 7 days).
  const md = `${Math.max(st.movementRetentionDays, 3)} days`;
  const movePts = await db.execute(sql`delete from movement_points where at < now() - ${md}::interval`);
  await db.execute(sql`delete from wifi_scans where at < now() - ${md}::interval`);
  await db.execute(sql`delete from ble_sightings where at < now() - ${md}::interval`);
  await db.execute(sql`delete from activity_events where at < now() - ${md}::interval`);
  await db.execute(sql`delete from ble_tokens where valid_to < now() - interval '1 day'`);
  const moveSegs = await db.execute(sql`delete from movement_segments s where s.ended_at < now() - ${md}::interval
    and not exists (select 1 from lost_item_reports r where r.segment_id = s.id and r.created_at >= now() - ${d}::interval)`);
  const lost = await db.execute(sql`delete from lost_item_reports where created_at < now() - ${d}::interval`);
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
  // AI data: field reports (may name people) and any kept ID photos follow the same period unless under legal hold;
  // cleared movement advisories too. The AI call audit holds no personal data and is kept for a year.
  const fieldReports = await db.execute(sql`delete from field_reports r where r.created_at < now() - ${d}::interval
    and not exists (select 1 from incidents i where (i.id = r.incident_id or (r.trip_id is not null and i.trip_id = r.trip_id)) and i.legal_hold)`);
  const idImages = await db.execute(sql`delete from ai_images where created_at < now() - ${d}::interval`);
  // Map replay history follows the positions it replays: trip status changes go with the same period (legal hold kept);
  // closed geofence revisions (zone shapes and settings, no personal data) are kept for a year.
  const tripEvents = await db.execute(sql`delete from trip_events e where e.at < now() - ${d}::interval
    and not exists (select 1 from incidents i where i.trip_id = e.trip_id and i.legal_hold)`);
  await db.execute(sql`delete from geofence_revisions where valid_to is not null and valid_to < now() - interval '365 days'`);
  await db.execute(sql`delete from movement_advisories where cleared_at is not null and cleared_at < now() - ${d}::interval`);
  await db.execute(sql`delete from ai_calls where at < now() - interval '365 days'`);
  await db.execute(sql`delete from otp_codes where expires_at < now() - interval '1 day'`);
  await db.execute(sql`delete from sessions where expires_at < now()`);
  await db.execute(sql`delete from passenger_sessions where expires_at < now()`);
  const n = (x: unknown) => (x as { count?: number } | undefined)?.count ?? 0;
  return { days, movementDays: st.movementRetentionDays, movementPoints: n(movePts), rides: n(moveSegs), lostItems: n(lost), passengers: n(pax), positions: n(pos), travelReports: n(reports), messages: n(msgs), bookings: n(bookings), manifestPdfs: n(pdfs), fieldReports: n(fieldReports), idImages: n(idImages), tripEvents: n(tripEvents) };
}
