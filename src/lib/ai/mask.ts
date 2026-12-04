/**
 * Masking applied to every piece of text before it is sent to an AI provider.
 * - Nigerian phone numbers (0803…, 234803…, +234 803…) → "[phone …12]".
 * - NIN or any other run of 10+ digits → "[number …1234]" (keeps the last 4, as the client asked for NIN).
 * - Email addresses → "[email]".
 * Spaces and dashes inside numbers are handled ("0803 123 4567", "123-4567-8901").
 */
const PHONE = /(?<!\d)(?:\+?234[\s-]?|0)[789][01](?:[\s-]?\d){8}(?!\d)/g;
const LONG_NUMBER = /(?<!\d)\d(?:[\s-]?\d){9,}(?!\d)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const digits = (s: string) => s.replace(/\D/g, "");

export function maskPii(text: string): string {
  if (!text) return text;
  return text
    .replace(EMAIL, "[email]")
    .replace(PHONE, (m) => `[phone …${digits(m).slice(-2)}]`)
    .replace(LONG_NUMBER, (m) => `[number …${digits(m).slice(-4)}]`);
}

/** NIN for display or prompts: only the last 4 digits. */
export function maskNinLast4(nin: string | null | undefined): string | null {
  const d = digits(String(nin ?? ""));
  return d ? `•••••••${d.slice(-4)}` : null;
}

/** True when the text still contains something that looks like a phone number or NIN (used in tests and as a last guard). */
export function hasRawPii(text: string): boolean {
  PHONE.lastIndex = 0; LONG_NUMBER.lastIndex = 0;
  return new RegExp(PHONE.source).test(text) || new RegExp(LONG_NUMBER.source).test(text);
}
