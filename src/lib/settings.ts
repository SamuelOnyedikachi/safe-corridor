import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Platform settings. Env vars give the defaults; the super admin's saved values (platform_settings table) override them.
 * Every value is parsed defensively: blank, invalid or out-of-range input falls back to the default, so a bad value can never
 * make the public map live (delay 0) or switch retention off.
 */
export interface PlatformSettings {
  publicDelayMin: number;      // minutes the public map lags behind
  retentionDays: number;       // passenger PII and positions are deleted after this many days (unless under legal hold)
  smsDriver: "log" | "termii"; // log = print to server logs only
  smsSenderId: string;         // registered alphanumeric sender ID (Termii)
  defaultAckSeconds: number;   // default acknowledge timer for operators without their own value
  escalateToCentral: boolean;  // step 1: unacknowledged operator alarms move to the central 24/7 room
  pageManagers: boolean;       // step 2: SMS the operator's duty line
  reminderMinutes: number;     // step 3+: repeat reminders every N minutes
  require2fa: boolean;         // admins and control-room staff must set up two-step sign-in
  overduePercent: number;      // departed trip raises overdue after this % of expectedMinutes
}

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
  publicDelayMin: [5, 720], retentionDays: [7, 3650], defaultAckSeconds: [30, 1800], reminderMinutes: [1, 120], overduePercent: [110, 400],
} as const;

/** Defaults from the environment, with the built-in fallbacks. */
export function envDefaults(env: Record<string, string | undefined> = process.env): PlatformSettings {
  return {
    publicDelayMin: intOr(env.PUBLIC_DELAY_MINUTES, 30, ...LIMITS.publicDelayMin),
    retentionDays: intOr(env.RETENTION_DAYS, 90, ...LIMITS.retentionDays),
    smsDriver: driverOr(env.SMS_DRIVER, "log"),
    smsSenderId: senderOr(env.TERMII_SENDER_ID, "SafeCorr"),
    defaultAckSeconds: intOr(env.DEFAULT_ACK_SECONDS, 120, ...LIMITS.defaultAckSeconds),
    escalateToCentral: boolOr(env.ESCALATE_TO_CENTRAL, true),
    pageManagers: boolOr(env.PAGE_MANAGERS, true),
    reminderMinutes: intOr(env.ESCALATION_REMINDER_MINUTES, 5, ...LIMITS.reminderMinutes),
    require2fa: boolOr(env.REQUIRE_2FA, false),
    overduePercent: intOr(env.OVERDUE_PERCENT, 150, ...LIMITS.overduePercent),
  };
}

/** Merges saved values over defaults, parsing each one the same robust way. */
export function mergeSettings(saved: Record<string, unknown>, d: PlatformSettings = envDefaults()): PlatformSettings {
  const has = (k: string) => saved[k] !== undefined && saved[k] !== null && saved[k] !== "";
  return {
    publicDelayMin: has("publicDelayMin") ? intOr(saved.publicDelayMin, d.publicDelayMin, ...LIMITS.publicDelayMin) : d.publicDelayMin,
    retentionDays: has("retentionDays") ? intOr(saved.retentionDays, d.retentionDays, ...LIMITS.retentionDays) : d.retentionDays,
    smsDriver: has("smsDriver") ? driverOr(saved.smsDriver, d.smsDriver) : d.smsDriver,
    smsSenderId: has("smsSenderId") ? senderOr(saved.smsSenderId, d.smsSenderId) : d.smsSenderId,
    defaultAckSeconds: has("defaultAckSeconds") ? intOr(saved.defaultAckSeconds, d.defaultAckSeconds, ...LIMITS.defaultAckSeconds) : d.defaultAckSeconds,
    escalateToCentral: has("escalateToCentral") ? boolOr(saved.escalateToCentral, d.escalateToCentral) : d.escalateToCentral,
    pageManagers: has("pageManagers") ? boolOr(saved.pageManagers, d.pageManagers) : d.pageManagers,
    reminderMinutes: has("reminderMinutes") ? intOr(saved.reminderMinutes, d.reminderMinutes, ...LIMITS.reminderMinutes) : d.reminderMinutes,
    require2fa: has("require2fa") ? boolOr(saved.require2fa, d.require2fa) : d.require2fa,
    overduePercent: has("overduePercent") ? intOr(saved.overduePercent, d.overduePercent, ...LIMITS.overduePercent) : d.overduePercent,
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
export function invalidateSettings() { cache = null; }

/** Saves only the keys given; a null value removes the override so the env default applies again. */
export async function saveSettings(values: Partial<Record<keyof PlatformSettings, unknown>>, userId: string) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (value === null || value === "") await db.delete(schema.platformSettings).where(eqKey(key));
    else await db.insert(schema.platformSettings).values({ key, value: value as object, updatedBy: userId })
      .onConflictDoUpdate({ target: schema.platformSettings.key, set: { value: value as object, updatedBy: userId, updatedAt: new Date() } });
  }
  invalidateSettings();
}
const eqKey = (k: string) => eq(schema.platformSettings.key, k);
