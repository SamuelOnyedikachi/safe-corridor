import type { PassengerChecks } from "@/db/schema";
import type { StepMode, VerificationSettings } from "./settings";

export const LEVELS = [
  { level: 0, code: "L0", label: "Staff-entered", detail: "Typed by staff, nothing checked" },
  { level: 1, code: "L1", label: "Contact confirmed", detail: "Next-of-kin phone confirmed" },
  { level: 2, code: "L2", label: "Phone verified", detail: "Passenger owns the phone (OTP)" },
  { level: 3, code: "L3", label: "NIN verified", detail: "Identity matched through a licensed NIN provider" },
] as const;

export function computeLevel(f: { passengerPhoneOtp?: boolean; nokConfirmed?: boolean; ninVerified?: boolean }): number {
  if (f.ninVerified) return 3;
  if (f.passengerPhoneOtp) return 2;
  if (f.nokConfirmed) return 1;
  return 0;
}
export const levelFromChecks = (c: PassengerChecks) => computeLevel({ nokConfirmed: !!c.nokCall, passengerPhoneOtp: !!c.phoneOtp, ninVerified: c.nin?.status === "verified" });

export const levelInfo = (n: number) => LEVELS[Math.max(0, Math.min(3, n))];

export const ID_TYPES = { voter_card: "Voter card", drivers_licence: "Driver licence", passport: "International passport", nin_slip: "NIN slip / card", other: "Other photo ID" } as const;
export type IdType = keyof typeof ID_TYPES;
export const isIdType = (s: unknown): s is IdType => typeof s === "string" && s in ID_TYPES;

export const STEP_LABEL: Record<keyof Omit<VerificationSettings, "minLevel">, string> = {
  nokCall: "L1 · next-of-kin call confirmed",
  phoneOtp: "L2 · passenger phone OTP",
  nin: "L3 · NIN check with a provider",
  ninCapture: "NIN typed on the form",
  photoId: "Photo ID seen by the clerk",
  phonePresent: "Passenger phone number given",
};

/** Short list of the checks done on one passenger, for the manifest and directory. */
export function checksDone(c: PassengerChecks, hasNin: boolean): string[] {
  const out: string[] = [];
  if (c.phonePresent) out.push("Phone given");
  if (c.photoId) out.push(`Photo ID: ${ID_TYPES[c.photoId.type as IdType] ?? c.photoId.type}`);
  if (hasNin) out.push(c.nin ? `NIN ${c.nin.status.replace("_", " ")}` : "NIN recorded");
  if (c.nokCall) out.push("NOK call confirmed");
  if (c.phoneOtp) out.push("Phone OTP");
  return out;
}

/** Problems found when a passenger is added (form fields the super admin made required). */
export function captureProblems(v: VerificationSettings, f: { phone: boolean; nin: boolean; photoId: boolean }): string | null {
  if (v.phonePresent === "required" && !f.phone) return "A passenger phone number is required by the platform's verification settings.";
  if (v.ninCapture === "required" && !f.nin) return "A NIN is required by the platform's verification settings.";
  if (v.photoId === "required" && !f.photoId) return "Tick that you saw a photo ID (and pick its type). The platform requires it.";
  return null;
}

/** Why a passenger cannot depart, or null. Missing NIN never blocks unless the settings require it. */
export function departureProblem(v: VerificationSettings, operatorMin: number | undefined | null, p: { checks: PassengerChecks; level: number; hasNin: boolean; hasPhone: boolean }): string | null {
  const min = Math.max(v.minLevel, operatorMin ?? 0);
  if (p.level < min) return `below the minimum verification L${min}`;
  const req = (m: StepMode) => m === "required";
  if (req(v.nokCall) && !p.checks.nokCall) return "next-of-kin call not confirmed";
  if (req(v.phoneOtp) && !p.checks.phoneOtp) return "phone OTP not done";
  if (req(v.nin) && p.checks.nin?.status !== "verified") return "NIN not verified";
  if (req(v.ninCapture) && !p.hasNin) return "no NIN recorded";
  if (req(v.photoId) && !p.checks.photoId) return "photo ID not seen";
  if (req(v.phonePresent) && !p.hasPhone) return "no phone number";
  return null;
}

/* ---------------- NIN provider ---------------- */

export type { NinResult, NinProvider } from "./nin";
export { ninProvider, ninProviderConfigured, ninProviderLive, ninProblems } from "./nin";

export const cleanNin = (raw: unknown) => String(raw ?? "").replace(/\D/g, "");
