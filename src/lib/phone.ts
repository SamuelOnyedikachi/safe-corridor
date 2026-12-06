/** Normalise a Nigerian phone number to 234XXXXXXXXXX. Returns null if it doesn't look valid. */
export function normalizeNgPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  if (/^[789]\d{9}$/.test(d)) d = "234" + d;
  return /^234[789][01]\d{8}$/.test(d) ? d : null;
}

export function maskPhone(p: string) {
  return p.length > 7 ? p.slice(0, 6) + "•••" + p.slice(-3) : "•••";
}

/** Canonical login / staff-account phone: E.164 with a leading +, e.g. +2348031234567. */
export function toE164Ng(input: string | null | undefined): string | null {
  const n = normalizeNgPhone(input);
  return n ? `+${n}` : null;
}

/** True when the string looks like a phone rather than a username (even if it is not a valid Nigerian number). */
export function looksLikeNgPhone(input: string): boolean {
  const s = input.trim();
  if (!s || /[a-z@]/i.test(s)) return false;
  const digits = s.replace(/\D/g, "");
  return digits.length >= 10 || /^\+?234/.test(s.replace(/[^\d+]/g, "")) || /^0\d{3,}$/.test(digits);
}
