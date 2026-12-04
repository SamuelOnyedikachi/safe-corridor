-- Premium UI round: theme preference, staff AI assistant sessions, message attachments and seed markers.
-- Additive only (IF NOT EXISTS everywhere), safe on a live database with real data.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "prefs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid REFERENCES "tenants"("id") ON DELETE CASCADE,
	"thread_id" uuid,
	"uploader_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"kind" text DEFAULT 'file' NOT NULL,
	"data_enc" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_attachments_thread" ON "message_attachments" ("thread_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_attachments_uploader" ON "message_attachments" ("uploader_user_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_chat_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"title" text DEFAULT 'New chat' NOT NULL,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_chat_sessions_user" ON "ai_chat_sessions" ("user_id","updated_at");--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN IF NOT EXISTS "seed_key" text;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN IF NOT EXISTS "seed_key" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "seed_key" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "seed_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "parks_seed_key" ON "parks" ("seed_key") WHERE "seed_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "routes_seed_key" ON "routes" ("seed_key") WHERE "seed_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vehicles_seed_key" ON "vehicles" ("seed_key") WHERE "seed_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trips_seed_key" ON "trips" ("seed_key") WHERE "seed_key" IS NOT NULL;
