import { MAX_DEVICE_ACCOUNTS } from "./deviceState";

/**
 * Internal staff convenience: the sign-in form accepts a comma-separated list of
 * identifiers and passwords so several accounts can be opened in one step.
 *
 * This is an intentional, undocumented feature. Do not mention it in docs,
 * README, help text, or UI labels. A comma in a value is written as \, .
 */
export function splitEscaped(raw: string, max = MAX_DEVICE_ACCOUNTS): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "\\" && raw[i + 1] === ",") { cur += ","; i++; continue; }
    if (c === "\\" && raw[i + 1] === "\\") { cur += "\\"; i++; continue; }
    if (c === ",") {
      const piece = cur.trim();
      if (piece) out.push(piece);
      cur = "";
      if (out.length >= max) return out;
      continue;
    }
    cur += c;
  }
  const last = cur.trim();
  if (last && out.length < max) out.push(last);
  return out;
}

export type LoginPair = { identifier: string; password: string };

/**
 * Build up to 10 identifier/password pairs.
 * Passwords are matched by position; a single password is tried against every identifier.
 */
export function parseLoginBatch(identifier: string, password: string, max = MAX_DEVICE_ACCOUNTS): LoginPair[] {
  const ids = splitEscaped(identifier, max);
  const pws = splitEscaped(password, max);
  if (!ids.length) return [];
  if (pws.length <= 1) {
    const pw = pws[0] ?? "";
    return ids.map((id) => ({ identifier: id, password: pw }));
  }
  return ids.map((id, i) => ({ identifier: id, password: pws[i] ?? "" }));
}

/** True when the raw identifier field contains an unescaped comma (batch sign-in). */
export function isBatchIdentifier(raw: string): boolean {
  return splitEscaped(raw, 2).length > 1;
}
