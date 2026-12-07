import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { effectiveAttribution } from "@/lib/map/attribution";

/**
 * Platform settings. Env vars give the defaults; the super admin's saved values (platform_settings table) override them.
 * Every value is parsed defensively: blank, invalid or out-of-range input falls back to the default, so a bad value can never
 * make the public map live (delay 0) or switch retention off.
 */
export interface PlatformSettings {
  publicDelayMin: number;      // minutes the public map lags behind
  retentionDays: number;       // passenger PII and positions are deleted after this many days (unless under legal hold)
  movementRetentionDays: number; // opt-in everyday movement: raw points and rides are deleted after this many days
  smsDriver: "log" | "termii"; // log = print to server logs only
  smsSenderId: string;         // registered alphanumeric sender ID (Termii)
  defaultAckSeconds: number;   // default acknowledge timer for operators without their own value
  escalateToCentral: boolean;  // step 1: unacknowledged operator alarms move to the central 24/7 room
  pageManagers: boolean;       // step 2: SMS the operator's duty line
  reminderMinutes: number;     // step 3+: repeat reminders every N minutes
  require2fa: boolean;         // admins and control-room staff must set up two-step sign-in
  overduePercent: number;      // departed trip raises overdue after this % of expectedMinutes
  /** CisTech (super admin + central room) manifest and directory access: always, or only while an incident is active (default). */
  cistechManifestRead: ManifestRead;
  proximityEnabled: boolean;   // warn other drivers near a major incident
  proximityRadiusKm: number;   // straight-line radius around the incident
  proximityAheadKm: number;    // how far back along a shared corridor to warn drivers heading towards it
  agencyAutoFeed: boolean;     // high-severity incidents are sent to matching agencies (by kind and state) automatically
  feeBps: number;              // platform fee in basis points (500 = 5%)
  holdMinutes: number;         // online booking seat hold
  missingAfterMin: number;     // minutes after arrival before un-scanned passengers raise missing_passenger
  /** Staff roles that get the drawing tools on the public live map (super admin always; signed-out visitors never). Default none. */
  liveDrawRoles: DrawRole[];
  /** Private interstate trips in the passenger app (own car, not through a park). */
  privateTripsEnabled: boolean;
  privateGraceMin: number;     // a private trip is overdue this long after its expected arrival ...
  privateSignalMin: number;    // ... and only when the phone has also been silent this long
  /** The public ambulance onboarding page (/ambulance/join) accepts applications. */
  ambulanceOnboarding: boolean;
  ambulanceRadiusKm: number;   // how far from an incident to look for available ambulances
  hospitalBufferKm: number;    // hospitals import: keep facilities within this distance of a route or corridor
  hospitalNearKm: number;      // review queue highlight: "close to the highway" threshold
  geofencesEnabled: boolean;   // custom geofence zones raise alarms / control-room notices on enter, exit and dwell
  zoneWarnings: boolean;       // warn drivers (banner, Acknowledge, SMS fallback) when they enter a live advisory or risk zone
  autoDepart: boolean;         // a boarding trip whose vehicle leaves the origin park is marked departed (departedBy "geofence")
  privateGeofences: boolean;   // private trips: warn the traveller in no-go, restricted, advisory and risk zones (Acknowledge in the app)
  mapAttribution: string;      // bottom-right attribution on every map (sanitised HTML); empty = the default CisTech Map + OpenStreetMap line
}

export const DRAW_ROLES = ["owner_admin", "control_operator", "park_clerk", "driver", "agency_officer", "central_operator", "corridor_admin", "park_manager", "finance"] as const;
export type DrawRole = (typeof DRAW_ROLES)[number];
export function drawRolesOr(raw: unknown, def: DrawRole[]): DrawRole[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : null;
  if (!list) return def;
  return [...new Set(list.map((x) => String(x).trim()).filter((x): x is DrawRole => (DRAW_ROLES as readonly string[]).includes(x)))];
}

export type ManifestRead = "always" | "incident_only";
export const manifestReadOr = (raw: unknown, def: ManifestRead): ManifestRead => (raw === "always" || raw === "incident_only" ? raw : def);

export function intOr(raw: unknown, def: number, min: number, max: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return Number.isInteger(raw) && raw >= min && raw <= max ? raw : def;
  const s = String(raw ?? "").trim();
  if (!/^-?\d+$/.test(s)) return def;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
}
export function boolOr(raw: unknown, def: boolean): boolean {
  if (typeof raw === "boolean") return raw;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(s)) return true;
  if (["false", "0", "no", "off"].includes(s)) return false;
  return def;
}
const senderOr = (raw: unknown, def: string) => { const s = String(raw ?? "").trim(); return /^[A-Za-z0-9 ]{3,11}$/.test(s) ? s : def; };
const driverOr = (raw: unknown, def: "log" | "termii"): "log" | "termii" => { const s = String(raw ?? "").trim().toLowerCase(); return s === "termii" || s === "log" ? s : def; };

export const LIMITS = {
  publicDelayMin: [5, 720], retentionDays: [7, 3650], movementRetentionDays: [7, 365], defaultAckSeconds: [30, 1800], reminderMinutes: [1, 120], overduePercent: [110, 400],
  proximityRadiusKm: [1, 50], proximityAheadKm: [0, 200], feeBps: [0, 2000], holdMinutes: [3, 60], missingAfterMin: [5, 240],
  privateGraceMin: [10, 720], privateSignalMin: [5, 240], ambulanceRadiusKm: [5, 300], hospitalBufferKm: [1, 20], hospitalNearKm: [1, 20],
} as const;
/** On/off switches saved from the Platform settings form (an unticked box saves "off"). */
export const SETTING_SWITCHES = ["escalateToCentral", "pageManagers", "require2fa", "proximityEnabled", "agencyAutoFeed", "privateTripsEnabled", "ambulanceOnboarding", "geofencesEnabled", "zoneWarnings", "autoDepart", "privateGeofences"] as const;

/** Defaults from the environment, with the built-in fallbacks. */
export function envDefaults(env: Record<string, string | undefined> = process.env): PlatformSettings {
  return {
    publicDelayMin: intOr(env.PUBLIC_DELAY_MINUTES, 30, ...LIMITS.publicDelayMin),
    retentionDays: intOr(env.RETENTION_DAYS, 90, ...LIMITS.retentionDays),
    movementRetentionDays: intOr(env.MOVEMENT_RETENTION_DAYS, 30, ...LIMITS.movementRetentionDays),
    smsDriver: driverOr(env.SMS_DRIVER, "log"),
    smsSenderId: senderOr(env.TERMII_SENDER_ID, "SafeCorr"),
    defaultAckSeconds: intOr(env.DEFAULT_ACK_SECONDS, 120, ...LIMITS.defaultAckSeconds),
    escalateToCentral: boolOr(env.ESCALATE_TO_CENTRAL, true),
    pageManagers: boolOr(env.PAGE_MANAGERS, true),
    reminderMinutes: intOr(env.ESCALATION_REMINDER_MINUTES, 5, ...LIMITS.reminderMinutes),
    require2fa: boolOr(env.REQUIRE_2FA, false),
    overduePercent: intOr(env.OVERDUE_PERCENT, 150, ...LIMITS.overduePercent),
    cistechManifestRead: manifestReadOr(env.CISTECH_MANIFEST_READ, "incident_only"),
    proximityEnabled: boolOr(env.PROXIMITY_ALERTS, true),
    proximityRadiusKm: intOr(env.PROXIMITY_RADIUS_KM, 5, ...LIMITS.proximityRadiusKm),
    proximityAheadKm: intOr(env.PROXIMITY_AHEAD_KM, 30, ...LIMITS.proximityAheadKm),
    agencyAutoFeed: boolOr(env.AGENCY_AUTO_FEED, true),
    feeBps: intOr(env.PLATFORM_FEE_BPS, 500, ...LIMITS.feeBps),
    holdMinutes: intOr(env.BOOKING_HOLD_MINUTES, 10, ...LIMITS.holdMinutes),
    missingAfterMin: intOr(env.MISSING_PASSENGER_MINUTES, 30, ...LIMITS.missingAfterMin),
    liveDrawRoles: drawRolesOr(env.LIVE_DRAW_ROLES ?? "", []),
    privateTripsEnabled: boolOr(env.PRIVATE_TRIPS, true),
    privateGraceMin: intOr(env.PRIVATE_TRIP_GRACE_MINUTES, 60, ...LIMITS.privateGraceMin),
    privateSignalMin: intOr(env.PRIVATE_TRIP_SIGNAL_MINUTES, 20, ...LIMITS.privateSignalMin),
    ambulanceOnboarding: boolOr(env.AMBULANCE_ONBOARDING, true),
    ambulanceRadiusKm: intOr(env.AMBULANCE_RADIUS_KM, 60, ...LIMITS.ambulanceRadiusKm),
    hospitalBufferKm: intOr(env.HOSPITAL_BUFFER_KM, 5, ...LIMITS.hospitalBufferKm),
    hospitalNearKm: intOr(env.HOSPITAL_NEAR_KM, 3, ...LIMITS.hospitalNearKm),
    geofencesEnabled: boolOr(env.GEOFENCES, true),
    zoneWarnings: boolOr(env.ZONE_WARNINGS, true),
    autoDepart: boolOr(env.AUTO_DEPART, true),
    privateGeofences: boolOr(env.PRIVATE_GEOFENCES, true),
    mapAttribution: effectiveAttribution(env.MAP_ATTRIBUTION),
  };
}

/** Merges saved values over defaults, parsing each one the same robust way. */
export function mergeSettings(saved: Record<string, unknown>, d: PlatformSettings = envDefaults()): PlatformSettings {
  const has = (k: string) => saved[k] !== undefined && saved[k] !== null && saved[k] !== "";
  return {
    publicDelayMin: has("publicDelayMin") ? intOr(saved.publicDelayMin, d.publicDelayMin, ...LIMITS.publicDelayMin) : d.publicDelayMin,
    retentionDays: has("retentionDays") ? intOr(saved.retentionDays, d.retentionDays, ...LIMITS.retentionDays) : d.retentionDays,
    movementRetentionDays: has("movementRetentionDays") ? intOr(saved.movementRetentionDays, d.movementRetentionDays, ...LIMITS.movementRetentionDays) : d.movementRetentionDays,
    smsDriver: has("smsDriver") ? driverOr(saved.smsDriver, d.smsDriver) : d.smsDriver,
    smsSenderId: has("smsSenderId") ? senderOr(saved.smsSenderId, d.smsSenderId) : d.smsSenderId,
    defaultAckSeconds: has("defaultAckSeconds") ? intOr(saved.defaultAckSeconds, d.defaultAckSeconds, ...LIMITS.defaultAckSeconds) : d.defaultAckSeconds,
    escalateToCentral: has("escalateToCentral") ? boolOr(saved.escalateToCentral, d.escalateToCentral) : d.escalateToCentral,
    pageManagers: has("pageManagers") ? boolOr(saved.pageManagers, d.pageManagers) : d.pageManagers,
    reminderMinutes: has("reminderMinutes") ? intOr(saved.reminderMinutes, d.reminderMinutes, ...LIMITS.reminderMinutes) : d.reminderMinutes,
    require2fa: has("require2fa") ? boolOr(saved.require2fa, d.require2fa) : d.require2fa,
    overduePercent: has("overduePercent") ? intOr(saved.overduePercent, d.overduePercent, ...LIMITS.overduePercent) : d.overduePercent,
    cistechManifestRead: has("cistechManifestRead") ? manifestReadOr(saved.cistechManifestRead, d.cistechManifestRead) : d.cistechManifestRead,
    proximityEnabled: has("proximityEnabled") ? boolOr(saved.proximityEnabled, d.proximityEnabled) : d.proximityEnabled,
    proximityRadiusKm: has("proximityRadiusKm") ? intOr(saved.proximityRadiusKm, d.proximityRadiusKm, ...LIMITS.proximityRadiusKm) : d.proximityRadiusKm,
    proximityAheadKm: has("proximityAheadKm") ? intOr(saved.proximityAheadKm, d.proximityAheadKm, ...LIMITS.proximityAheadKm) : d.proximityAheadKm,
    agencyAutoFeed: has("agencyAutoFeed") ? boolOr(saved.agencyAutoFeed, d.agencyAutoFeed) : d.agencyAutoFeed,
    feeBps: has("feeBps") ? intOr(saved.feeBps, d.feeBps, ...LIMITS.feeBps) : d.feeBps,
    holdMinutes: has("holdMinutes") ? intOr(saved.holdMinutes, d.holdMinutes, ...LIMITS.holdMinutes) : d.holdMinutes,
    missingAfterMin: has("missingAfterMin") ? intOr(saved.missingAfterMin, d.missingAfterMin, ...LIMITS.missingAfterMin) : d.missingAfterMin,
    liveDrawRoles: saved.liveDrawRoles !== undefined && saved.liveDrawRoles !== null ? drawRolesOr(saved.liveDrawRoles, d.liveDrawRoles) : d.liveDrawRoles,
    privateTripsEnabled: has("privateTripsEnabled") ? boolOr(saved.privateTripsEnabled, d.privateTripsEnabled) : d.privateTripsEnabled,
    privateGraceMin: has("privateGraceMin") ? intOr(saved.privateGraceMin, d.privateGraceMin, ...LIMITS.privateGraceMin) : d.privateGraceMin,
    privateSignalMin: has("privateSignalMin") ? intOr(saved.privateSignalMin, d.privateSignalMin, ...LIMITS.privateSignalMin) : d.privateSignalMin,
    ambulanceOnboarding: has("ambulanceOnboarding") ? boolOr(saved.ambulanceOnboarding, d.ambulanceOnboarding) : d.ambulanceOnboarding,
    ambulanceRadiusKm: has("ambulanceRadiusKm") ? intOr(saved.ambulanceRadiusKm, d.ambulanceRadiusKm, ...LIMITS.ambulanceRadiusKm) : d.ambulanceRadiusKm,
    hospitalBufferKm: has("hospitalBufferKm") ? intOr(saved.hospitalBufferKm, d.hospitalBufferKm, ...LIMITS.hospitalBufferKm) : d.hospitalBufferKm,
    hospitalNearKm: has("hospitalNearKm") ? intOr(saved.hospitalNearKm, d.hospitalNearKm, ...LIMITS.hospitalNearKm) : d.hospitalNearKm,
    geofencesEnabled: has("geofencesEnabled") ? boolOr(saved.geofencesEnabled, d.geofencesEnabled) : d.geofencesEnabled,
    zoneWarnings: has("zoneWarnings") ? boolOr(saved.zoneWarnings, d.zoneWarnings) : d.zoneWarnings,
    autoDepart: has("autoDepart") ? boolOr(saved.autoDepart, d.autoDepart) : d.autoDepart,
    privateGeofences: has("privateGeofences") ? boolOr(saved.privateGeofences, d.privateGeofences) : d.privateGeofences,
    mapAttribution: has("mapAttribution") && typeof saved.mapAttribution === "string" ? effectiveAttribution(saved.mapAttribution) : d.mapAttribution,
  };
}

let cache: { at: number; p: Promise<PlatformSettings> } | null = null;
const TTL = 10_000;

/** Current settings (cached 10 s per process). If the table is missing or the DB fails, env defaults are used. */
export function getSettings(): Promise<PlatformSettings> {
  if (!cache || Date.now() - cache.at > TTL) {
    const p = db.select().from(schema.platformSettings)
      .then((rows) => mergeSettings(Object.fromEntries(rows.map((r) => [r.key, r.value]))))
      .catch(() => envDefaults());
    cache = { at: Date.now(), p };
  }
  return cache.p;
}
export function invalidateSettings() { cache = null; vcache = null; acache = null; }

/** Saves only the keys given; a null value removes the override so the env default applies again. */
export async function saveSettings(values: Partial<Record<keyof PlatformSettings | "verification" | "ambulanceVerification", unknown>>, userId: string) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (value === null || value === "") await db.delete(schema.platformSettings).where(eqKey(key));
    else await db.insert(schema.platformSettings).values({ key, value: value as object, updatedBy: userId })
      .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value: value as object, updatedBy: userId, updatedAt: new Date() } });
  }
  invalidateSettings();
}
const eqKey = (k: string) => eq(schema.platformSettings.key, k);

/* ---------------- Verification settings ---------------- */

export type StepMode = "off" | "optional" | "required";
export const STEP_MODES: StepMode[] = ["off", "optional", "required"];
export const VERIFICATION_STEPS = ["nokCall", "phoneOtp", "nin", "ninCapture", "photoId", "phonePresent"] as const;
export type VerificationStep = (typeof VERIFICATION_STEPS)[number];
export interface VerificationSettings {
  /** L1 next-of-kin call confirmed by the clerk. */
  nokCall: StepMode;
  /** L2 passenger phone OTP. */
  phoneOtp: StepMode;
  /** L3 NIN check through a licensed provider (NIN_PROVIDER). Required is refused while the provider is "none". */
  nin: StepMode;
  /** Typing a NIN on the form (no provider call). Optional by default; never required unless set here. */
  ninCapture: StepMode;
  /** Clerk saw a photo ID (voter card, driver licence, passport, other). */
  photoId: StepMode;
  /** The passenger gave a phone number. */
  phonePresent: StepMode;
  /** Platform minimum level L0–L3. Operators can raise theirs, never go below this. */
  minLevel: number;
}
/** Lenient default: every step is available, none is required, minimum L0. */
export const VERIFICATION_DEFAULTS: VerificationSettings = { nokCall: "optional", phoneOtp: "optional", nin: "optional", ninCapture: "optional", photoId: "optional", phonePresent: "optional", minLevel: 0 };
const modeOr = (raw: unknown, def: StepMode): StepMode => (STEP_MODES.includes(raw as StepMode) ? (raw as StepMode) : def);

export function parseVerification(raw: unknown): VerificationSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...VERIFICATION_DEFAULTS };
  for (const k of VERIFICATION_STEPS) out[k] = modeOr(o[k], VERIFICATION_DEFAULTS[k]);
  out.minLevel = intOr(o.minLevel, 0, 0, 3);
  return out;
}

let vcache: { at: number; p: Promise<VerificationSettings> } | null = null;
export function getVerificationSettings(): Promise<VerificationSettings> {
  if (!vcache || Date.now() - vcache.at > TTL) {
    const p = db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, "verification"))
      .then((rows) => parseVerification(rows[0]?.value)).catch(() => ({ ...VERIFICATION_DEFAULTS }));
    vcache = { at: Date.now(), p };
  }
  return vcache.p;
}
export function invalidateVerification() { vcache = null; }

/** The operator's level can raise the platform minimum but never lower it. */
export const effectiveMinLevel = (platformMin: number, operatorMin: number | undefined | null) => Math.max(platformMin, operatorMin ?? 0);

/* ---------------- Ambulance provider verification (platform_settings key "ambulanceVerification") ---------------- */

export const AMBULANCE_STEPS = ["licenceDoc", "phoneCall", "registration", "inspection"] as const;
export type AmbulanceStep = (typeof AMBULANCE_STEPS)[number];
export const AMBULANCE_STEP_LABEL: Record<AmbulanceStep, string> = {
  licenceDoc: "Licence or authorisation document checked",
  phoneCall: "Call-back on a listed phone number",
  registration: "CAC registration (private) or ministry letter (government) checked",
  inspection: "Vehicle and base inspection",
};
export type AmbulanceVerification = Record<AmbulanceStep, StepMode>;
/** Lenient default, like passenger verification: every step available, none required. */
export const AMBULANCE_VERIFICATION_DEFAULTS: AmbulanceVerification = { licenceDoc: "optional", phoneCall: "optional", registration: "optional", inspection: "optional" };
export function parseAmbulanceVerification(raw: unknown): AmbulanceVerification {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...AMBULANCE_VERIFICATION_DEFAULTS };
  for (const k of AMBULANCE_STEPS) out[k] = modeOr(o[k], AMBULANCE_VERIFICATION_DEFAULTS[k]);
  return out;
}
let acache: { at: number; p: Promise<AmbulanceVerification> } | null = null;
export function getAmbulanceVerification(): Promise<AmbulanceVerification> {
  if (!acache || Date.now() - acache.at > TTL) {
    const p = db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, "ambulanceVerification"))
      .then((rows) => parseAmbulanceVerification(rows[0]?.value)).catch(() => ({ ...AMBULANCE_VERIFICATION_DEFAULTS }));
    acache = { at: Date.now(), p };
  }
  return acache.p;
}
