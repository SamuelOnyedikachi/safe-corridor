-- Get a ride: drivers available for rides, operator fares, ride requests with a 30 s offer cascade, and web push subscriptions.
CREATE TABLE IF NOT EXISTS "ride_drivers" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "vehicle_id" uuid REFERENCES "vehicles"("id") ON DELETE SET NULL,
  "available" boolean NOT NULL DEFAULT false,
  "available_since" timestamptz,
  "last_lat" double precision,
  "last_lon" double precision,
  "last_heading" double precision,
  "last_at" timestamptz,
  "rating_sum" integer NOT NULL DEFAULT 0,
  "rating_count" integer NOT NULL DEFAULT 0,
  "seed_key" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_drivers_available" ON "ride_drivers" ("available", "last_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ride_fares" (
  "tenant_id" uuid PRIMARY KEY REFERENCES "tenants"("id") ON DELETE CASCADE,
  "base_kobo" integer NOT NULL,
  "per_km_kobo" integer NOT NULL,
  "min_kobo" integer NOT NULL DEFAULT 0,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "ride_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "rider_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "pickup_lat" double precision NOT NULL,
  "pickup_lon" double precision NOT NULL,
  "pickup_label" text NOT NULL,
  "drop_lat" double precision NOT NULL,
  "drop_lon" double precision NOT NULL,
  "drop_label" text NOT NULL,
  "distance_m" integer NOT NULL,
  "fare_kobo" integer,
  "payment" text NOT NULL DEFAULT 'cash',
  "payment_ref" text,
  "status" text NOT NULL DEFAULT 'searching',
  "offer_driver_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "offer_expires_at" timestamptz,
  "tried" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "driver_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "vehicle_id" uuid REFERENCES "vehicles"("id") ON DELETE SET NULL,
  "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
  "trip_id" uuid REFERENCES "trips"("id") ON DELETE SET NULL,
  "rating" integer,
  "cancel_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "accepted_at" timestamptz,
  "picked_up_at" timestamptz,
  "completed_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_requests_rider" ON "ride_requests" ("rider_user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_requests_offer" ON "ride_requests" ("offer_driver_user_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_requests_driver" ON "ride_requests" ("driver_user_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ride_requests_trip" ON "ride_requests" ("trip_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "push_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "endpoint" text NOT NULL UNIQUE,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "last_ok_at" timestamptz
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "push_subscriptions_user" ON "push_subscriptions" ("user_id");
