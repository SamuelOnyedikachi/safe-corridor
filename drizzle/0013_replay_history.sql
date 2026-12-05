-- Map replay: a trip status timeline, versioned geofences (valid_from/valid_to), end times for advisories and risk zones,
-- and indexes for time-window reads. Additive only (IF NOT EXISTS / OR REPLACE), safe on a live database.
CREATE TABLE IF NOT EXISTS "trip_events" (
  "id" bigserial PRIMARY KEY,
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "tenant_id" uuid NOT NULL,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "from_status" text,
  "to_status" text NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_events_at" ON "trip_events" ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_events_trip_at" ON "trip_events" ("trip_id", "at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION sc_trip_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  INSERT INTO trip_events (trip_id, tenant_id, at, from_status, to_status)
  VALUES (NEW.id, NEW.tenant_id,
    CASE
      WHEN NEW.status::text IN ('departed', 'on_route') AND NEW.departed_at IS NOT NULL THEN NEW.departed_at
      WHEN NEW.status::text = 'arrived' AND NEW.arrived_at IS NOT NULL THEN NEW.arrived_at
      WHEN NEW.status::text = 'cancelled' AND NEW.cancelled_at IS NOT NULL THEN NEW.cancelled_at
      WHEN TG_OP = 'INSERT' THEN LEAST(now(), NEW.scheduled_at)
      ELSE now()
    END,
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.status::text END, NEW.status::text);
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "trips_status_history" ON "trips";--> statement-breakpoint
CREATE TRIGGER "trips_status_history" AFTER INSERT OR UPDATE OF "status" ON "trips" FOR EACH ROW EXECUTE FUNCTION sc_trip_event();--> statement-breakpoint
INSERT INTO "trip_events" ("trip_id", "tenant_id", "at", "from_status", "to_status")
SELECT t.id, t.tenant_id, LEAST(t.created_at, t.scheduled_at), NULL, 'scheduled' FROM trips t
WHERE NOT EXISTS (SELECT 1 FROM trip_events e WHERE e.trip_id = t.id);--> statement-breakpoint
INSERT INTO "trip_events" ("trip_id", "tenant_id", "at", "from_status", "to_status")
SELECT t.id, t.tenant_id, t.departed_at, 'scheduled', 'departed' FROM trips t
WHERE t.departed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trip_events e WHERE e.trip_id = t.id AND e.to_status = 'departed');--> statement-breakpoint
INSERT INTO "trip_events" ("trip_id", "tenant_id", "at", "from_status", "to_status")
SELECT t.id, t.tenant_id, t.arrived_at, 'departed', 'arrived' FROM trips t
WHERE t.arrived_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trip_events e WHERE e.trip_id = t.id AND e.to_status = 'arrived');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "geofence_revisions" (
  "id" bigserial PRIMARY KEY,
  "geofence_id" uuid NOT NULL,
  "tenant_id" uuid,
  "rev" integer NOT NULL,
  "valid_from" timestamp with time zone NOT NULL DEFAULT now(),
  "valid_to" timestamp with time zone,
  "snapshot" jsonb NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geofence_revisions_rev" ON "geofence_revisions" ("geofence_id", "rev");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geofence_revisions_from" ON "geofence_revisions" ("geofence_id", "valid_from");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geofence_revisions_window" ON "geofence_revisions" ("valid_from", "valid_to");--> statement-breakpoint
CREATE OR REPLACE FUNCTION sc_geofence_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE nxt integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE geofence_revisions SET valid_to = now() WHERE geofence_id = OLD.id AND valid_to IS NULL;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at' - 'updated_by') = (to_jsonb(OLD) - 'updated_at' - 'updated_by') THEN RETURN NEW; END IF;
  UPDATE geofence_revisions SET valid_to = now() WHERE geofence_id = NEW.id AND valid_to IS NULL;
  SELECT coalesce(max(rev), 0) + 1 INTO nxt FROM geofence_revisions WHERE geofence_id = NEW.id;
  INSERT INTO geofence_revisions (geofence_id, tenant_id, rev, valid_from, snapshot)
  VALUES (NEW.id, NEW.tenant_id, nxt, now(), to_jsonb(NEW) - 'geojson' - 'created_by' - 'updated_by');
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "geofences_revision_history" ON "geofences";--> statement-breakpoint
CREATE TRIGGER "geofences_revision_history" AFTER INSERT OR UPDATE OR DELETE ON "geofences" FOR EACH ROW EXECUTE FUNCTION sc_geofence_revision();--> statement-breakpoint
INSERT INTO "geofence_revisions" ("geofence_id", "tenant_id", "rev", "valid_from", "snapshot")
SELECT g.id, g.tenant_id, 1, g.created_at, to_jsonb(g) - 'geojson' - 'created_by' - 'updated_by' FROM geofences g
WHERE NOT EXISTS (SELECT 1 FROM geofence_revisions r WHERE r.geofence_id = g.id);--> statement-breakpoint
ALTER TABLE "advisories" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;--> statement-breakpoint
UPDATE "advisories" SET "ended_at" = "updated_at" WHERE NOT "active" AND "ended_at" IS NULL;--> statement-breakpoint
ALTER TABLE "risk_corridors" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "risk_corridors" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;--> statement-breakpoint
UPDATE "risk_corridors" SET "created_at" = LEAST("created_at", "updated_at") WHERE "created_at" > "updated_at";--> statement-breakpoint
UPDATE "risk_corridors" SET "ended_at" = "updated_at" WHERE NOT "active" AND "ended_at" IS NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION sc_active_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.active AND NOT NEW.active THEN NEW.ended_at := now();
  ELSIF NEW.active AND NOT OLD.active THEN NEW.ended_at := NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "advisories_active_window" ON "advisories";--> statement-breakpoint
CREATE TRIGGER "advisories_active_window" BEFORE UPDATE OF "active" ON "advisories" FOR EACH ROW EXECUTE FUNCTION sc_active_window();--> statement-breakpoint
DROP TRIGGER IF EXISTS "risk_corridors_active_window" ON "risk_corridors";--> statement-breakpoint
CREATE TRIGGER "risk_corridors_active_window" BEFORE UPDATE OF "active" ON "risk_corridors" FOR EACH ROW EXECUTE FUNCTION sc_active_window();--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "positions_at" ON "positions" ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_events_at" ON "zone_events" ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_created_at" ON "incidents" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proximity_alerts_created_at" ON "proximity_alerts" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "traveller_alerts_created_at" ON "traveller_alerts" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "advisories_window" ON "advisories" ("starts_at", "ended_at");
