import { type AnyPgColumn, pgTable, uuid, text, timestamp, boolean, integer, doublePrecision, jsonb, bigserial, pgEnum, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";

export const tenantType = pgEnum("tenant_type", ["platform", "company", "park", "fleet", "agency"]);
export const roleEnum = pgEnum("role", ["owner_admin", "control_operator", "park_clerk", "driver", "agency_officer", "central_operator", "corridor_admin"]);
export const tripStatus = pgEnum("trip_status", ["scheduled", "boarding", "departed", "arrived", "cancelled"]);
export const triggerEnum = pgEnum("alert_trigger", ["panic", "duress", "passenger_panic", "crash", "deviation", "long_stop", "signal_loss", "tamper"]);
export const incidentStatus = pgEnum("incident_status", ["open", "acknowledged", "confirmed", "false_alarm", "closed"]);
export const severityEnum = pgEnum("severity", ["low", "medium", "high"]);

export type TenantSettings = { ackSeconds?: number; longStopMin?: number; signalLossMin?: number; deviationM?: number; minVerification?: number };

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  type: tenantType("type").notNull(),
  state: text("state"),
  phone: text("phone"),
  settings: jsonb("settings").$type<TenantSettings>().notNull().default({}),
  isDemo: boolean("is_demo").notNull().default(false),
  /** active | suspended. Members of a suspended organisation lose its roles until it is reactivated. */
  status: text("status").notNull().default("active"),
  /** own: alarms go to the operator's room; central: straight to the central 24/7 room; auto: own room if it has control operators. */
  controlRoom: text("control_room").notNull().default("auto"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  phone: text("phone"),
  passwordHash: text("password_hash").notNull(),
  isSuperAdmin: boolean("is_super_admin").notNull().default(false),
  status: text("status").notNull().default("active"),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  /** Two-step sign-in (TOTP). The secret is AES-GCM encrypted; recovery codes are stored as HMACs and used once. */
  totpSecretEnc: text("totp_secret_enc"),
  totpPendingEnc: text("totp_pending_enc"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  totpLastStep: integer("totp_last_step"),
  totpRecovery: jsonb("totp_recovery").$type<string[]>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const memberships = pgTable("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  role: roleEnum("role").notNull(),
}, (t) => [uniqueIndex("membership_unique").on(t.userId, t.tenantId, t.role)]);

export const parks = pgTable("parks", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lon: doublePrecision("lon").notNull(),
  radiusM: integer("radius_m").notNull().default(300),
  active: boolean("active").notNull().default(true),
});

export const routes = pgTable("routes", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  origin: text("origin").notNull(),
  destination: text("destination").notNull(),
  path: jsonb("path").$type<[number, number][]>().notNull(),
  bufferM: integer("buffer_m").notNull().default(1000),
  expectedMinutes: integer("expected_minutes").notNull(),
  source: text("source").notNull().default("manual"),
  active: boolean("active").notNull().default(true),
});

export const riskCorridors = pgTable("risk_corridors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  severity: severityEnum("severity").notNull().default("medium"),
  polygon: jsonb("polygon").$type<[number, number][]>().notNull(),
  signalLossMin: integer("signal_loss_min").notNull().default(10),
  longStopMin: integer("long_stop_min").notNull().default(10),
  activeFromHour: integer("active_from_hour"),
  activeToHour: integer("active_to_hour"),
  notes: text("notes"),
  isDemo: boolean("is_demo").notNull().default(false),
  version: integer("version").notNull().default(1),
  active: boolean("active").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const corridorVersions = pgTable("corridor_versions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  corridorId: uuid("corridor_id").notNull().references(() => riskCorridors.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  changedBy: uuid("changed_by").references(() => users.id),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const vehicles = pgTable("vehicles", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  plate: text("plate").notNull(),
  kind: text("kind").notNull().default("bus"),
  model: text("model"),
  seats: integer("seats").notNull(),
  active: boolean("active").notNull().default(true),
}, (t) => [uniqueIndex("vehicle_plate").on(t.tenantId, t.plate)]);

export const devices = pgTable("devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  identifier: text("identifier").notNull().unique(),
  model: text("model"),
  protocol: text("protocol"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
});

export const drivers = pgTable("drivers", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  licenseNo: text("license_no"),
  duressPinHash: text("duress_pin_hash"),
  cancelPinHash: text("cancel_pin_hash"),
});

export const trips = pgTable("trips", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id),
  driverUserId: uuid("driver_user_id").references(() => users.id),
  routeId: uuid("route_id").notNull().references(() => routes.id),
  parkId: uuid("park_id").references(() => parks.id),
  code: text("code").notNull().unique(),
  status: tripStatus("status").notNull().default("scheduled"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  departedAt: timestamp("departed_at", { withTimezone: true }),
  arrivedAt: timestamp("arrived_at", { withTimezone: true }),
  lastLat: doublePrecision("last_lat"),
  lastLon: doublePrecision("last_lon"),
  lastSpeedKph: doublePrecision("last_speed_kph"),
  lastHeading: doublePrecision("last_heading"),
  lastFixAt: timestamp("last_fix_at", { withTimezone: true }),
  stoppedSince: timestamp("stopped_since", { withTimezone: true }),
  offRouteM: integer("off_route_m"),
  progress: doublePrecision("progress"),
  /** Set when the trip was created from a recurring schedule; (scheduleId, serviceDate) is unique so generation is idempotent. */
  scheduleId: uuid("schedule_id").references((): AnyPgColumn => schedules.id, { onDelete: "set null" }),
  serviceDate: text("service_date"),
  /** Departures board: expected new departure time and a short public-safe reason. */
  delayedUntil: timestamp("delayed_until", { withTimezone: true }),
  delayReason: text("delay_reason"),
  cancelReason: text("cancel_reason"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("trips_status").on(t.status), index("trips_scheduled_at").on(t.scheduledAt), uniqueIndex("trips_schedule_day").on(t.scheduleId, t.serviceDate)]);

/** Recurring departures (e.g. Lagos → Abuja, 06:30, Mon–Sat). The worker turns them into trips for today and tomorrow. */
export const schedules = pgTable("schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  routeId: uuid("route_id").notNull().references(() => routes.id),
  parkId: uuid("park_id").references(() => parks.id),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id),
  driverUserId: uuid("driver_user_id").references(() => users.id, { onDelete: "set null" }),
  /** Local (Africa/Lagos) departure time, HH:MM. */
  departTime: text("depart_time").notNull(),
  /** ISO weekdays it runs on, 1 = Monday … 7 = Sunday, e.g. "123456". */
  days: text("days").notNull().default("1234567"),
  validFrom: text("valid_from").notNull(),
  validTo: text("valid_to"),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("schedules_tenant").on(t.tenantId, t.active)]);

export const passengers = pgTable("passengers", {
  id: uuid("id").primaryKey().defaultRandom(),
  tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
  seatNo: integer("seat_no").notNull(),
  nameEnc: text("name_enc").notNull(),
  phoneEnc: text("phone_enc"),
  phoneHash: text("phone_hash"),
  nokNameEnc: text("nok_name_enc").notNull(),
  nokPhoneEnc: text("nok_phone_enc").notNull(),
  nokRelationship: text("nok_relationship"),
  verificationLevel: integer("verification_level").notNull().default(0),
  ninVerified: boolean("nin_verified").notNull().default(false),
  ageBand: text("age_band"),
  guardianSeat: integer("guardian_seat"),
  boardingStatus: text("boarding_status").notNull().default("booked"),
  source: text("source").notNull().default("staff"),
  consentAt: timestamp("consent_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("passenger_seat").on(t.tripId, t.seatNo)]);

export const otpCodes = pgTable("otp_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  phoneHash: text("phone_hash").notNull(),
  purpose: text("purpose").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const positions = pgTable("positions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
  tripId: uuid("trip_id").references(() => trips.id, { onDelete: "set null" }),
  at: timestamp("at", { withTimezone: true }).notNull(),
  lat: doublePrecision("lat").notNull(),
  lon: doublePrecision("lon").notNull(),
  speedKph: doublePrecision("speed_kph"),
  heading: doublePrecision("heading"),
  source: text("source").notNull(),
  late: boolean("late").notNull().default(false),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("positions_trip_at").on(t.tripId, t.at), index("positions_vehicle_at").on(t.vehicleId, t.at)]);

export const incidents = pgTable("incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  tripId: uuid("trip_id").references(() => trips.id),
  vehicleId: uuid("vehicle_id").notNull().references(() => vehicles.id),
  trigger: triggerEnum("trigger").notNull(),
  severity: severityEnum("severity").notNull(),
  status: incidentStatus("status").notNull().default("open"),
  silent: boolean("silent").notNull().default(false),
  owningRoom: text("owning_room").notNull().default("operator"),
  assignedUserId: uuid("assigned_user_id").references(() => users.id),
  ackDeadline: timestamp("ack_deadline", { withTimezone: true }).notNull(),
  escalationLevel: integer("escalation_level").notNull().default(0),
  ackAt: timestamp("ack_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  agencyTenantId: uuid("agency_tenant_id").references(() => tenants.id),
  outcome: text("outcome"),
  lat: doublePrecision("lat"),
  lon: doublePrecision("lon"),
  legalHold: boolean("legal_hold").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("incidents_status").on(t.status)]);

export const incidentEvents = pgTable("incident_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  incidentId: uuid("incident_id").notNull().references(() => incidents.id, { onDelete: "cascade" }),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  type: text("type").notNull(),
  note: text("note"),
  data: jsonb("data"),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
});

export const outbox = pgTable("outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  channel: text("channel").notNull(),
  toEnc: text("to_enc").notNull(),
  body: text("body").notNull(),
  purpose: text("purpose").notNull(),
  incidentId: uuid("incident_id").references(() => incidents.id, { onDelete: "set null" }),
  status: text("status").notNull().default("pending"),
  provider: text("provider"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  reason: text("reason"),
  ip: text("ip"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export const agencyGrants = pgTable("agency_grants", {
  incidentId: uuid("incident_id").notNull().references(() => incidents.id, { onDelete: "cascade" }),
  agencyTenantId: uuid("agency_tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  grantedBy: uuid("granted_by").references(() => users.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.incidentId, t.agencyTenantId] })]);

/** Platform-wide settings edited by the super admin. Env vars are the defaults; a row here overrides them. */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Live road advisories drawn on the map (roadblock, flood, closure, construction, security). Staff see the shapes; the public sees a coarse point. */
export const advisories = pgTable("advisories", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // roadblock | flood | closure | construction | security | other
  title: text("title").notNull(),
  details: text("details"),
  severity: severityEnum("severity").notNull().default("medium"),
  /** GeoJSON FeatureCollection drawn with the map toolkit (lines, polygons, markers, labels). */
  shapes: jsonb("shapes").$type<{ type: "FeatureCollection"; features: unknown[] }>().notNull(),
  centerLon: doublePrecision("center_lon").notNull(),
  centerLat: doublePrecision("center_lat").notNull(),
  area: text("area"),
  isPublic: boolean("is_public").notNull().default(true),
  active: boolean("active").notNull().default(true),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  isDemo: boolean("is_demo").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("advisories_active").on(t.active, t.expiresAt)]);

/** Landmarks for incidents: police, hospitals, FRSC, fuel. Entered by admins or imported from a cited dataset. */
export const landmarks = pgTable("landmarks", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // police | hospital | frsc | fuel | other
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lon: doublePrecision("lon").notNull(),
  state: text("state"),
  phone: text("phone"),
  notes: text("notes"),
  source: text("source").notNull().default("manual"),
  verified: boolean("verified").notNull().default(false),
  active: boolean("active").notNull().default(true),
  isDemo: boolean("is_demo").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("landmarks_kind").on(t.kind, t.active)]);

export type Tenant = typeof tenants.$inferSelect;
export type User = typeof users.$inferSelect;
export type Trip = typeof trips.$inferSelect;
export type Route = typeof routes.$inferSelect;
export type RiskCorridor = typeof riskCorridors.$inferSelect;
export type Incident = typeof incidents.$inferSelect;
export type Passenger = typeof passengers.$inferSelect;
export type Park = typeof parks.$inferSelect;
export type Schedule = typeof schedules.$inferSelect;
export type Advisory = typeof advisories.$inferSelect;
export type Landmark = typeof landmarks.$inferSelect;
