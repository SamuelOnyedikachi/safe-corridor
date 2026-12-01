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

export const levelInfo = (n: number) => LEVELS[Math.max(0, Math.min(3, n))];
