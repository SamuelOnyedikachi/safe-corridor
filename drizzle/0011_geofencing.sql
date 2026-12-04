-- Geofencing: custom zones staff draw (polygon, circle, or a state / senatorial district from the bundled boundaries),
-- per-vehicle zone state for clean enter / exit / dwell events, and the zone entry and exit history.
-- Additive only (IF NOT EXISTS everywhere), safe on a live database. The new enum value is added but not used in this
-- migration (Postgres forbids that in one transaction). The optional PostGIS column lives in extensions.sql.
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'geofence';--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "departed_by" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "geofences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid REFERENCES "tenants"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"kind" text DEFAULT 'watch' NOT NULL,
	"action" text DEFAULT 'notify' NOT NULL,
	"shape" text NOT NULL,
	"ring" jsonb NOT NULL,
	"center_lon" double precision NOT NULL,
	"center_lat" double precision NOT NULL,
	"radius_m" integer,
	"area_ref" text,
	"bbox" jsonb NOT NULL,
	"geojson" text NOT NULL,
	"alert_enter" boolean DEFAULT true NOT NULL,
	"alert_exit" boolean DEFAULT false NOT NULL,
	"dwell_min" integer,
	"active_from_min" integer,
	"active_to_min" integer,
	"severity" "severity" DEFAULT 'medium' NOT NULL,
	"applies_to" text DEFAULT 'all' NOT NULL,
	"applies_tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
	"applies_route_id" uuid REFERENCES "routes"("id") ON DELETE SET NULL,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geofences_active" ON "geofences" ("active","tenant_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "zone_state" (
	"zone_key" text NOT NULL,
	"vehicle_id" uuid NOT NULL REFERENCES "vehicles"("id") ON DELETE CASCADE,
	"trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
	"inside" boolean DEFAULT false NOT NULL,
	"entered_at" timestamp with time zone,
	"pending" text,
	"pending_count" integer DEFAULT 0 NOT NULL,
	"pending_since" timestamp with time zone,
	"last_fix_at" timestamp with time zone,
	"dwell_alerted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zone_state_pk" PRIMARY KEY ("zone_key","vehicle_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_state_inside" ON "zone_state" ("inside") WHERE "inside";--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "zone_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"zone_type" text NOT NULL,
	"geofence_id" uuid REFERENCES "geofences"("id") ON DELETE CASCADE,
	"zone_ref" uuid,
	"zone_name" text NOT NULL,
	"zone_kind" text,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"vehicle_id" uuid NOT NULL REFERENCES "vehicles"("id") ON DELETE CASCADE,
	"trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
	"event" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"dwell_min" integer,
	"outcome" text DEFAULT 'logged' NOT NULL,
	"incident_id" uuid REFERENCES "incidents"("id") ON DELETE SET NULL,
	"message_id" uuid REFERENCES "messages"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_events_geofence" ON "zone_events" ("geofence_id","at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_events_vehicle" ON "zone_events" ("vehicle_id","at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_events_trip" ON "zone_events" ("trip_id","at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "zone_events_tenant" ON "zone_events" ("tenant_id","at");
