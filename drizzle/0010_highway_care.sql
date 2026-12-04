-- Highway care round: private interstate trips, hospitals near highways (OpenStreetMap / registry import with a review queue),
-- ambulance providers (self-onboarding, verification, dispatch). Additive only (IF NOT EXISTS everywhere), safe on a live
-- database with real data. New enum values are added but not used inside this migration (Postgres forbids that in one transaction).
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'ambulance';--> statement-breakpoint
ALTER TYPE "tenant_type" ADD VALUE IF NOT EXISTS 'ambulance';--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'operator' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trips_kind_status" ON "trips" ("kind","status");--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "owner_phone_hash" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vehicles_owner" ON "vehicles" ("owner_phone_hash") WHERE "owner_phone_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "review_status" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "osm_id" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "external_id" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "level" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "lga" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "original_name" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "tags" jsonb;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "suggestion" jsonb;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "highway_distance_m" integer;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "highway_name" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "duplicate_of" uuid;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "reject_reason" text;--> statement-breakpoint
ALTER TABLE "landmarks" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "landmarks_osm_id" ON "landmarks" ("osm_id") WHERE "osm_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "landmarks_external_id" ON "landmarks" ("external_id") WHERE "external_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "landmarks_review" ON "landmarks" ("review_status","kind");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "private_travellers" (
	"phone_hash" text PRIMARY KEY NOT NULL,
	"name_enc" text NOT NULL,
	"phone_enc" text NOT NULL,
	"nin_enc" text,
	"nin_hash" text,
	"nok_name_enc" text,
	"nok_phone_enc" text,
	"nok_relationship" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "private_companions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_hash" text NOT NULL,
	"name_enc" text NOT NULL,
	"nok_name_enc" text,
	"nok_phone_enc" text,
	"relationship" text,
	"age_band" text DEFAULT 'adult' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "private_companions_owner" ON "private_companions" ("phone_hash");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "private_trips" (
	"trip_id" uuid PRIMARY KEY NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
	"phone_hash" text NOT NULL,
	"origin_state" text,
	"origin_lga" text,
	"origin_label" text NOT NULL,
	"dest_state" text,
	"dest_lga" text,
	"dest_label" text NOT NULL,
	"dest_lat" double precision NOT NULL,
	"dest_lon" double precision NOT NULL,
	"expected_arrival_at" timestamp with time zone NOT NULL,
	"checkin_every_min" integer DEFAULT 60 NOT NULL,
	"last_checkin_at" timestamp with time zone,
	"checkin_prompted_at" timestamp with time zone,
	"share_token_hash" text,
	"share_expires_at" timestamp with time zone,
	"overdue_raised_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "private_trips_owner" ON "private_trips" ("phone_hash","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "private_trips_share" ON "private_trips" ("share_token_hash") WHERE "share_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ambulance_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
	"org_name" text NOT NULL,
	"provider_type" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"phones" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"base_state" text NOT NULL,
	"base_lga" text,
	"base_address" text,
	"base_lat" double precision NOT NULL,
	"base_lon" double precision NOT NULL,
	"route_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"corridor_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"highways" text,
	"coverage_km" integer DEFAULT 50 NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"is_24h" boolean DEFAULT true NOT NULL,
	"hours" text,
	"licence_no" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reviewed_at" timestamp with time zone,
	"reject_reason" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ambulance_providers_status" ON "ambulance_providers" ("status","available");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ambulance_providers_tenant" ON "ambulance_providers" ("tenant_id") WHERE "tenant_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ambulance_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL REFERENCES "ambulance_providers"("id") ON DELETE CASCADE,
	"label" text DEFAULT 'licence' NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"data_enc" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ambulance_documents_provider" ON "ambulance_documents" ("provider_id");--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'agency' NOT NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "provider_id" uuid REFERENCES "ambulance_providers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "responder_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "hospital_landmark_id" uuid REFERENCES "landmarks"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "hospital_name" text;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "distance_m" integer;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "declined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "decline_reason" text;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "last_lat" double precision;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "last_lon" double precision;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "last_fix_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dispatches_provider" ON "dispatches" ("provider_id","status");
