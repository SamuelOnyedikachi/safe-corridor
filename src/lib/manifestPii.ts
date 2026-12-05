/** Manifest PII is shown with asterisks. Each field is revealed on its own, after an audited request. */

export const MANIFEST_PII_FIELDS = ["name", "phone", "nin", "nokName", "nokPhone"] as const;
export type ManifestPiiField = (typeof MANIFEST_PII_FIELDS)[number];
export const isPiiField = (s: string): s is ManifestPiiField => (MANIFEST_PII_FIELDS as readonly string[]).includes(s);

function stars(n: number) { return "*".repeat(Math.max(4, n)); }

/** First few letters, then asterisks. Never the full name. */
export function starName(name: string): string {
  const t = name.trim();
  if (!t) return "****";
  const first = t.split(/\s+/)[0] ?? t;
  const keep = Math.min(3, first.length);
  return first.slice(0, keep) + stars(Math.max(4, t.length - keep));
}

export function starPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return "****";
  return d.slice(0, 3) + stars(d.length - 6) + d.slice(-3);
}

export function starNin(nin: string | null | undefined): string {
  const d = String(nin ?? "").replace(/\D/g, "");
  if (!d) return "—";
  if (d.length < 7) return "****";
  return d.slice(0, 2) + stars(d.length - 4) + d.slice(-2);
}

export function starText(value: string, kind: ManifestPiiField): string {
  if (kind === "phone" || kind === "nokPhone") return starPhone(value);
  if (kind === "nin") return starNin(value);
  return starName(value);
}
