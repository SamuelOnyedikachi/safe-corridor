-- AI features (Replicate or mock provider). Every table here holds suggestions or metadata; nothing changes a manifest or an incident by itself.
CREATE TABLE IF NOT EXISTS "ai_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"feature" text NOT NULL,
	"provider" text NOT NULL,
	"model" text,
	"actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"actor_kind" text DEFAULT 'staff' NOT NULL,
	"ok" boolean NOT NULL,
	"latency_ms" integer,
	"cost_usd" double precision,
	"input_chars" integer,
	"output_chars" integer,
	"error" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_calls_at" ON "ai_calls" ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_calls_feature" ON "ai_calls" ("feature","at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_embeddings" (
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"tenant_id" uuid,
	"model" text NOT NULL,
	"dim" integer NOT NULL,
	"text_hash" text NOT NULL,
	"vec" real[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_embeddings_pk" PRIMARY KEY ("entity","entity_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_embeddings_model" ON "ai_embeddings" ("entity","model");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "field_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"via" text DEFAULT 'text' NOT NULL,
	"trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
	"tenant_id" uuid REFERENCES "tenants"("id") ON DELETE CASCADE,
	"reporter_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reporter_phone_hash" text,
	"text_enc" text NOT NULL,
	"lang" text,
	"ai_trigger" text,
	"ai_severity" text,
	"ai_summary" text,
	"ai_confidence" double precision,
	"ai_model" text,
	"status" text DEFAULT 'new' NOT NULL,
	"incident_id" uuid REFERENCES "incidents"("id") ON DELETE SET NULL,
	"reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "field_reports_status" ON "field_reports" ("status","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_briefs" (
	"incident_id" uuid PRIMARY KEY NOT NULL REFERENCES "incidents"("id") ON DELETE CASCADE,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"model" text,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"generated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"edited_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"edited_at" timestamp with time zone,
	"published_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"published_at" timestamp with time zone
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "route_profiles" (
	"route_id" uuid PRIMARY KEY NOT NULL REFERENCES "routes"("id") ON DELETE CASCADE,
	"trips" integer NOT NULL,
	"samples" integer NOT NULL,
	"profile" jsonb NOT NULL,
	"durations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movement_advisories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"score" double precision NOT NULL,
	"explanation" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone,
	"ack_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"ack_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "movement_active" ON "movement_advisories" ("trip_id","kind") WHERE "cleared_at" IS NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hotspot_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signature" text NOT NULL,
	"name" text NOT NULL,
	"polygon" jsonb NOT NULL,
	"center" jsonb NOT NULL,
	"incident_count" integer NOT NULL,
	"night_share" double precision NOT NULL,
	"active_from_hour" integer,
	"active_to_hour" integer,
	"severity" text DEFAULT 'medium' NOT NULL,
	"triggers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"explanation" text NOT NULL,
	"status" text DEFAULT 'suggested' NOT NULL,
	"corridor_id" uuid REFERENCES "risk_corridors"("id") ON DELETE SET NULL,
	"decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hotspot_signature" ON "hotspot_suggestions" ("signature");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "duplicate_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" text NOT NULL,
	"a_id" uuid NOT NULL,
	"b_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"note" text,
	"decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "duplicate_pair" ON "duplicate_decisions" ("entity","a_id","b_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"data_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "travel_reports" ADD COLUMN IF NOT EXISTS "trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "travel_reports" ADD COLUMN IF NOT EXISTS "ai_assisted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Optional pgvector. Guarded like PostGIS in 0007: without the extension (or the right to create it) the step is skipped with a
-- notice and similarity is computed from the real[] column instead. With it, an extra "emb" vector column is kept in step.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS vector;
    EXCEPTION WHEN others THEN RAISE NOTICE 'pgvector not enabled: %', SQLERRM;
    END;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'ai_embeddings' AND column_name = 'emb') THEN
      EXECUTE 'ALTER TABLE ai_embeddings ADD COLUMN emb vector';
    END IF;
  END IF;
EXCEPTION WHEN others THEN RAISE NOTICE 'pgvector column not added: %', SQLERRM;
END $$;
