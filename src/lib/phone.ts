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
