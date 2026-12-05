-- Operator-like groups (Private trips, Government trips with convoys), private-trip zone warnings with Acknowledge,
-- stable keys for sample geofences, and plain names for sample data. Additive only (IF NOT EXISTS), safe on a live database.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "group_kind" text DEFAULT 'operator' NOT NULL;--> statement-breakpoint
UPDATE "tenants" SET "group_kind" = 'private', "name" = 'Private trips' WHERE "slug" = 'private-travellers';--> statement-breakpoint
ALTER TABLE "geofences" ADD COLUMN IF NOT EXISTS "seed_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geofences_seed_key_unique" ON "geofences" ("seed_key");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "convoys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seed_key" text,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"route_id" uuid REFERENCES "routes"("id") ON DELETE SET NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"departed_at" timestamp with time zone,
	"arrived_at" timestamp with time zone,
	"notes" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "convoys_code_unique" ON "convoys" ("code");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "convoys_seed_key_unique" ON "convoys" ("seed_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "convoys_tenant" ON "convoys" ("tenant_id", "scheduled_at");--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "convoy_id" uuid REFERENCES "convoys"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trips_convoy" ON "trips" ("convoy_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "traveller_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"zone_event_id" uuid REFERENCES "zone_events"("id") ON DELETE SET NULL,
	"zone_key" text NOT NULL,
	"zone_type" text NOT NULL,
	"zone_name" text NOT NULL,
	"zone_kind" text,
	"severity" "severity" DEFAULT 'medium' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ack_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"incident_id" uuid REFERENCES "incidents"("id") ON DELETE SET NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "traveller_alerts_trip" ON "traveller_alerts" ("trip_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "traveller_alerts_open" ON "traveller_alerts" ("created_at") WHERE "ack_at" IS NULL AND "escalated_at" IS NULL;--> statement-breakpoint
UPDATE "zone_events" SET "zone_name" = btrim(regexp_replace("zone_name", '\s*\((demo|sample)[^)]*\)', '', 'gi')) WHERE "zone_name" ~* '\((demo|sample)';--> statement-breakpoint
UPDATE "geofences" SET "name" = btrim(regexp_replace("name", '\s*\((demo|sample)[^)]*\)', '', 'gi')), "notes" = btrim(regexp_replace(coalesce("notes", ''), '^Demo zone[^.]*\.\s*', '', 'i')) WHERE "is_demo" AND ("name" ~* '\(demo' OR "notes" ~* '^Demo zone');
