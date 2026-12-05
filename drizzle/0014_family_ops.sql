-- Family safety links, manifest access (auto-send and requests), PII-safe ops,
-- trip notes, walk-on join, deposit/cash-desk, and operator pilots.
-- Additive only (IF NOT EXISTS), safe on a live database.

CREATE TABLE IF NOT EXISTS "family_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "passenger_id" uuid REFERENCES "passengers"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "token_enc" text,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "family_links_token" ON "family_links" ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_links_trip" ON "family_links" ("trip_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "manifest_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "requester_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "requester_tenant_id" uuid REFERENCES "tenants"("id"),
  "reason" text,
  "status" text NOT NULL DEFAULT 'pending',
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manifest_requests_trip" ON "manifest_requests" ("trip_id", "status");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "manifest_dispatches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "audience" text NOT NULL,
  "recipient_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "recipient_tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
  "sent_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manifest_dispatches_trip" ON "manifest_dispatches" ("trip_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "href" text,
  "kind" text NOT NULL DEFAULT 'info',
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_user" ON "notifications" ("user_id", "created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "trip_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "author_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_label" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'note',
  "body" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_notes_trip" ON "trip_notes" ("trip_id", "created_at");--> statement-breakpoint

ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "join_qr_token_hash" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "join_qr_token_enc" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "join_pin_hash" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "join_pin_enc" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN IF NOT EXISTS "join_pin_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trips_join_qr" ON "trips" ("join_qr_token_hash") WHERE "join_qr_token_hash" IS NOT NULL;--> statement-breakpoint

ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "deposit_kobo" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "balance_due_kobo" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "balance_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "balance_method" text;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cash_desk_closes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
  "closed_by" uuid REFERENCES "users"("id"),
  "expected_cash_kobo" integer NOT NULL,
  "counted_kobo" integer NOT NULL,
  "variance_kobo" integer NOT NULL,
  "notes" text,
  "closed_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cash_desk_trip" ON "cash_desk_closes" ("trip_id");--> statement-breakpoint

ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "pilot_max_vehicles" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "pilot_ends_at" timestamp with time zone;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "manifest_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "uploaded_by" uuid REFERENCES "users"("id"),
  "suggestion" jsonb,
  "status" text NOT NULL DEFAULT 'pending',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "manifest_photos_trip" ON "manifest_photos" ("trip_id");
