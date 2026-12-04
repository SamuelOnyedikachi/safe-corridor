ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'park_manager';--> statement-breakpoint
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'finance';--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "agency_kind" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "coverage_states" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "account_type" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique" ON "users" ("email");--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN IF NOT EXISTS "authority_tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "nin_hash" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "manifest_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "manifest_closed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "manifest_pdf" bytea;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "manifest_sha256" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "arrived_by" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "missing_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "nin_enc" text;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "nin_hash" text;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "checks" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "photo_id_type" text;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "boarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN IF NOT EXISTS "disembarked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "passengers_nin_hash" ON "passengers" ("nin_hash");--> statement-breakpoint
-- Existing passengers: record the checks implied by their stored level, so "checks done" is accurate after upgrade.
UPDATE "passengers" SET "checks" = jsonb_strip_nulls(jsonb_build_object(
  'phonePresent', CASE WHEN "phone_enc" IS NOT NULL THEN true END,
  'nokCall', CASE WHEN "verification_level" >= 1 THEN jsonb_build_object('at', "created_at") END,
  'phoneOtp', CASE WHEN "verification_level" >= 2 THEN jsonb_build_object('at', "created_at") END
)) WHERE "checks" = '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "travel_reports" ADD COLUMN IF NOT EXISTS "nin_hash" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "ack_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "acked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agency_grants" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_grants" ADD COLUMN IF NOT EXISTS "ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agency_grants" ADD COLUMN IF NOT EXISTS "ack_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proximity_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" uuid NOT NULL REFERENCES "incidents"("id") ON DELETE CASCADE,
	"trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
	"vehicle_id" uuid NOT NULL REFERENCES "vehicles"("id") ON DELETE CASCADE,
	"driver_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reason" text NOT NULL,
	"distance_m" integer NOT NULL,
	"message_id" uuid REFERENCES "messages"("id") ON DELETE SET NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proximity_incident_trip" ON "proximity_alerts" ("incident_id","trip_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proximity_incident" ON "proximity_alerts" ("incident_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dispatches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" uuid NOT NULL REFERENCES "incidents"("id") ON DELETE CASCADE,
	"agency_tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"unit" text NOT NULL,
	"status" text DEFAULT 'dispatched' NOT NULL,
	"eta_min" integer,
	"notes" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dispatches_incident" ON "dispatches" ("incident_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
	"seat_no" integer NOT NULL,
	"reference" text NOT NULL UNIQUE,
	"name_enc" text NOT NULL,
	"phone_enc" text NOT NULL,
	"phone_hash" text NOT NULL,
	"nin_enc" text,
	"nin_hash" text,
	"nok_name_enc" text NOT NULL,
	"nok_phone_enc" text NOT NULL,
	"nok_relationship" text,
	"amount_kobo" integer NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"hold_expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"passenger_id" uuid,
	"channel" text DEFAULT 'web' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_trip" ON "bookings" ("trip_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_phone" ON "bookings" ("phone_hash");--> statement-breakpoint
-- One live hold or paid booking per seat.
CREATE UNIQUE INDEX IF NOT EXISTS "bookings_live_seat" ON "bookings" ("trip_id","seat_no") WHERE "status" IN ('held','paid');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid REFERENCES "bookings"("id") ON DELETE SET NULL,
	"reference" text NOT NULL,
	"provider" text NOT NULL,
	"event" text NOT NULL,
	"amount_kobo" integer NOT NULL,
	"status" text NOT NULL,
	"raw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payments_ref_event" ON "payments" ("reference","event");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "revenue_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
	"passenger_id" uuid,
	"service_date" text NOT NULL,
	"channel" text NOT NULL,
	"gross_kobo" integer NOT NULL,
	"fee_bps" integer NOT NULL,
	"fee_kobo" integer NOT NULL,
	"operator_kobo" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"settlement_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "revenue_share_passenger" ON "revenue_shares" ("passenger_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "revenue_shares_tenant_day" ON "revenue_shares" ("tenant_id","service_date");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"service_date" text NOT NULL,
	"fares" integer NOT NULL,
	"online_gross_kobo" integer NOT NULL,
	"cash_gross_kobo" integer NOT NULL,
	"fee_kobo" integer NOT NULL,
	"net_payout_kobo" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"payout_ref" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "settlement_tenant_day" ON "settlements" ("tenant_id","service_date");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "device_tokens" (
	"session_id" text PRIMARY KEY NOT NULL REFERENCES "sessions"("id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"device_name" text,
	"app" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
-- Optional PostGIS and TimescaleDB. Each step is guarded: on plain Postgres (or without the right to create extensions) it is skipped with a notice.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS postgis;
    EXCEPTION WHEN others THEN RAISE NOTICE 'postgis not enabled: %', SQLERRM;
    END;
  END IF;
  -- TimescaleDB must be in shared_preload_libraries (the timescaledb-ha image does this); loading it otherwise is a fatal error.
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb')
     AND coalesce(current_setting('shared_preload_libraries', true), '') ILIKE '%timescaledb%' THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS timescaledb;
    EXCEPTION WHEN others THEN RAISE NOTICE 'timescaledb not enabled: %', SQLERRM;
    END;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'positions' AND column_name = 'geog') THEN
      EXECUTE 'ALTER TABLE positions ADD COLUMN geog geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'parks' AND column_name = 'geog') THEN
      EXECUTE 'ALTER TABLE parks ADD COLUMN geog geography(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) STORED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'trips' AND column_name = 'last_geog') THEN
      EXECUTE 'ALTER TABLE trips ADD COLUMN last_geog geography(Point,4326) GENERATED ALWAYS AS (CASE WHEN last_lat IS NULL OR last_lon IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint(last_lon, last_lat), 4326)::geography END) STORED';
    END IF;
    EXECUTE 'CREATE INDEX IF NOT EXISTS positions_geog_gist ON positions USING gist (geog)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS parks_geog_gist ON parks USING gist (geog)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS trips_last_geog_gist ON trips USING gist (last_geog)';
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
    IF NOT EXISTS (SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'positions') THEN
      -- A hypertable's unique keys must include the time column.
      EXECUTE 'ALTER TABLE positions DROP CONSTRAINT IF EXISTS positions_pkey';
      EXECUTE 'ALTER TABLE positions ADD PRIMARY KEY (id, at)';
      PERFORM create_hypertable('positions', 'at', chunk_time_interval => interval '1 day', migrate_data => true);
    END IF;
  END IF;
EXCEPTION WHEN others THEN RAISE NOTICE 'positions hypertable not created: %', SQLERRM;
END $$;
