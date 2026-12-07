-- Everyday movement (opt-in): consent, raw points (short retention), auto-detected ride segments with an
-- unconfirmed driver/vehicle match, and the lost-item relay between a rider and the matched driver.
CREATE TABLE IF NOT EXISTS "movement_consents" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "location" boolean NOT NULL DEFAULT false,
  "motion" boolean NOT NULL DEFAULT false,
  "version" text NOT NULL,
  "consented_at" timestamptz,
  "withdrawn_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "consent_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "signal" text NOT NULL,
  "granted" boolean NOT NULL,
  "version" text NOT NULL,
  "ip_hash" text,
  "at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consent_events_user" ON "consent_events" ("user_id", "at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "movement_points" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "at" timestamptz NOT NULL,
  "lat" double precision NOT NULL,
  "lon" double precision NOT NULL,
  "accuracy_m" double precision,
  "speed_kph" double precision,
  "heading" double precision,
  "motion" double precision,
  "source" text NOT NULL DEFAULT 'web',
  "received_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movement_points_user_at" ON "movement_points" ("user_id", "at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movement_points_at" ON "movement_points" ("at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "movement_segments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "started_at" timestamptz NOT NULL,
  "ended_at" timestamptz NOT NULL,
  "open" boolean NOT NULL DEFAULT true,
  "distance_m" integer NOT NULL DEFAULT 0,
  "avg_kph" double precision,
  "max_kph" double precision,
  "stops" integer NOT NULL DEFAULT 0,
  "start_lat" double precision NOT NULL,
  "start_lon" double precision NOT NULL,
  "end_lat" double precision NOT NULL,
  "end_lon" double precision NOT NULL,
  "start_place" text,
  "end_place" text,
  "path" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "mode" text NOT NULL DEFAULT 'ride',
  "mode_source" text NOT NULL DEFAULT 'auto',
  "driver_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "vehicle_id" uuid REFERENCES "vehicles"("id") ON DELETE SET NULL,
  "trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
  "match_status" text,
  "match_m" integer,
  "match_evidence" jsonb,
  "decided_at" timestamptz,
  "hidden_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movement_segments_user" ON "movement_segments" ("user_id", "started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "movement_segments_driver" ON "movement_segments" ("driver_user_id", "started_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lost_item_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "segment_id" uuid REFERENCES "movement_segments"("id") ON DELETE SET NULL,
  "reporter_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "driver_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "vehicle_id" uuid REFERENCES "vehicles"("id") ON DELETE SET NULL,
  "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
  "ride_at" timestamptz NOT NULL,
  "item" text NOT NULL,
  "details" text,
  "photo_id" uuid REFERENCES "message_attachments"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'open',
  "phone_shared_at" timestamptz,
  "abuse_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "abuse_reason" text,
  "abuse_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lost_item_reports_reporter" ON "lost_item_reports" ("reporter_user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lost_item_reports_driver" ON "lost_item_reports" ("driver_user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lost_item_reports_tenant" ON "lost_item_reports" ("tenant_id", "created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lost_item_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "report_id" uuid NOT NULL REFERENCES "lost_item_reports"("id") ON DELETE CASCADE,
  "from_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "kind" text NOT NULL DEFAULT 'text',
  "body_enc" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lost_item_messages_report" ON "lost_item_messages" ("report_id", "created_at");
