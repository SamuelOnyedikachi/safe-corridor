ALTER TABLE "tenants" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "cac_number" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "frsc_permit" text;--> statement-breakpoint
ALTER TABLE "parks" ALTER COLUMN "tenant_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "lga" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "zone" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "managing_union" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "manager_name" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "manager_phone" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "chairman_name" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "chairman_phone" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "capacity" integer;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "operating_hours" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "facilities" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "parks" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "parks_zone" ON "parks" USING btree ("zone","active");--> statement-breakpoint
CREATE UNIQUE INDEX "parks_platform_name_state" ON "parks" (lower("name"), lower(coalesce("state",''))) WHERE "tenant_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "parks_tenant_name" ON "parks" ("tenant_id", lower("name")) WHERE "tenant_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "origin_park_id" uuid;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "dest_park_id" uuid;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "fare_kobo" integer;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_origin_park_id_parks_id_fk" FOREIGN KEY ("origin_park_id") REFERENCES "public"."parks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_dest_park_id_parks_id_fk" FOREIGN KEY ("dest_park_id") REFERENCES "public"."parks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "route_stops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"route_id" uuid NOT NULL,
	"park_id" uuid,
	"name" text NOT NULL,
	"sequence" integer NOT NULL,
	"dist_from_origin_km" double precision,
	"fare_from_origin_kobo" integer,
	"travel_time_min" integer,
	"notes" text
);
--> statement-breakpoint
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_park_id_parks_id_fk" FOREIGN KEY ("park_id") REFERENCES "public"."parks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "route_stop_seq" ON "route_stops" USING btree ("route_id","sequence");--> statement-breakpoint
CREATE INDEX "route_stops_route" ON "route_stops" USING btree ("route_id");--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "year" integer;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "chassis" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "insurance_expires" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "roadworthiness_expires" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "fleet_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "license_expires" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "nin_enc" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "nin_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "blood_group" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "nok_name_enc" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "nok_phone_enc" text;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "dest_park_id" uuid;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "fare_kobo" integer;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_dest_park_id_parks_id_fk" FOREIGN KEY ("dest_park_id") REFERENCES "public"."parks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "dest_park_id" uuid;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "fare_kobo" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_dest_park_id_parks_id_fk" FOREIGN KEY ("dest_park_id") REFERENCES "public"."parks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN "fare_paid_kobo" integer;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN "payment_method" text;--> statement-breakpoint
ALTER TABLE "passengers" ADD COLUMN "payment_ref" text;--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'breakdown';--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'accident';--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'missing_passenger';--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'overdue';--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'security';--> statement-breakpoint
ALTER TYPE "alert_trigger" ADD VALUE IF NOT EXISTS 'other';--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "reported_by" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "reporter_phone_enc" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "description" text;--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"trip_id" uuid,
	"incident_id" uuid,
	"from_user_id" uuid,
	"to_user_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"route_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"sms_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_to" ON "messages" USING btree ("to_user_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_thread" ON "messages" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "messages_tenant" ON "messages" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE TABLE "travel_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_hash" text NOT NULL,
	"name_enc" text NOT NULL,
	"phone_enc" text NOT NULL,
	"nin_enc" text,
	"nok_name_enc" text,
	"nok_phone_enc" text,
	"park_id" uuid,
	"tenant_id" uuid,
	"plate" text,
	"travel_date" text NOT NULL,
	"seat" text,
	"notes" text,
	"status" text DEFAULT 'self_reported' NOT NULL,
	"passenger_id" uuid,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"reject_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "travel_reports" ADD CONSTRAINT "travel_reports_park_id_parks_id_fk" FOREIGN KEY ("park_id") REFERENCES "public"."parks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_reports" ADD CONSTRAINT "travel_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_reports" ADD CONSTRAINT "travel_reports_passenger_id_passengers_id_fk" FOREIGN KEY ("passenger_id") REFERENCES "public"."passengers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_reports" ADD CONSTRAINT "travel_reports_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "travel_reports_phone" ON "travel_reports" USING btree ("phone_hash","created_at");--> statement-breakpoint
CREATE INDEX "travel_reports_status" ON "travel_reports" USING btree ("status","travel_date");--> statement-breakpoint
CREATE TABLE "passenger_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"phone_hash" text NOT NULL,
	"phone_enc" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "pax_sessions_phone" ON "passenger_sessions" USING btree ("phone_hash");
