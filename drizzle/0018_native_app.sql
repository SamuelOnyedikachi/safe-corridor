-- Android/iOS app: device registry, opt-in Wi-Fi scans (hashed BSSID, no SSID), rotating Bluetooth IDs, nearby sightings, activity transitions.
ALTER TABLE "movement_consents" ADD COLUMN IF NOT EXISTS "wifi" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "movement_consents" ADD COLUMN IF NOT EXISTS "nearby" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "native_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "install_id" text NOT NULL,
  "platform" text NOT NULL,
  "app_version" text,
  "model" text,
  "last_seen_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "native_devices_user_install" ON "native_devices" ("user_id", "install_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wifi_scans" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "scan_id" uuid NOT NULL,
  "at" timestamptz NOT NULL,
  "lat" double precision,
  "lon" double precision,
  "accuracy_m" double precision,
  "bssid_hash" text NOT NULL,
  "rssi" integer,
  "freq_mhz" integer
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wifi_scans_user_at" ON "wifi_scans" ("user_id", "at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wifi_scans_bssid_at" ON "wifi_scans" ("bssid_hash", "at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ble_tokens" (
  "token" text PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "valid_from" timestamptz NOT NULL,
  "valid_to" timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ble_tokens_user" ON "ble_tokens" ("user_id", "valid_to");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ble_sightings" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "seen_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "at" timestamptz NOT NULL,
  "lat" double precision,
  "lon" double precision,
  "rssi" integer
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ble_sightings_user_at" ON "ble_sightings" ("user_id", "at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ble_sightings_seen_at" ON "ble_sightings" ("seen_user_id", "at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "activity_events" (
  "id" bigserial PRIMARY KEY,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "at" timestamptz NOT NULL,
  "activity" text NOT NULL,
  "entering" boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_events_user_at" ON "activity_events" ("user_id", "at");
