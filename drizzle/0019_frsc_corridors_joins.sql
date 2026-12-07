-- FRSC critical corridors on alarms, and passengers' own phones linked to trips (one-tap join, co-movement, walk-on).
ALTER TABLE "incidents" ADD COLUMN IF NOT EXISTS "frsc_corridor" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_frsc_corridor" ON "incidents" ("frsc_corridor") WHERE "frsc_corridor" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trip_joins" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "trip_id" uuid NOT NULL REFERENCES "trips"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "passenger_id" uuid REFERENCES "passengers"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "source" text NOT NULL DEFAULT 'tap',
  "confirmed" boolean NOT NULL DEFAULT false,
  "joined_lat" double precision,
  "joined_lon" double precision,
  "co_moved_m" double precision NOT NULL DEFAULT 0,
  "track" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "checked_at" timestamptz,
  "on_board_at" timestamptz,
  "ended_at" timestamptz,
  "end_reason" text,
  "notified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trip_joins_trip_user" ON "trip_joins" ("trip_id", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_joins_user" ON "trip_joins" ("user_id", "status");
