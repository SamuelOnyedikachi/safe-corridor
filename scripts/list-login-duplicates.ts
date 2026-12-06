/**
 * List conflicting staff/passenger login identifiers (username, email, phone)
 * after the same normalisation the 0015 migration applies. Run this before
 * `npm run db:migrate` if 0015 aborts, or to check a live database:
 *
 *   npm run login:duplicates
 *
 * Exits 1 when any conflict is found.
 */
import postgres from "postgres";
import { normalizeEmail } from "../src/lib/loginIdent";
import { toE164Ng } from "../src/lib/phone";

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/safecorridor";
const sql = postgres(url, { max: 1, onnotice: () => {} });

type Row = { id: string; username: string; email: string | null; phone: string | null; display_name: string };

function group<T>(rows: T[], key: (r: T) => string | null) {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()].filter(([, v]) => v.length > 1);
}

function line(r: Row, extra: string) {
  return `  ${r.display_name}  @${r.username}  ${r.id}  ${extra}`;
}

const rows = await sql<Row[]>`select id, username, email, phone, display_name from users`;
const emailDups = group(rows, (r) => normalizeEmail(r.email ?? "") ?? (r.email ? r.email.trim().toLowerCase() : null));
const phoneNorm = rows.map((r) => ({ ...r, e164: toE164Ng(r.phone) }));
const phoneDups = group(phoneNorm, (r) => r.e164);
const userDups = group(rows, (r) => r.username.trim().toLowerCase());
const badPhones = phoneNorm.filter((r) => r.phone && r.phone.trim() && !r.e164);
const cross: string[] = [];
const byEmail = new Map(rows.filter((r) => r.email).map((r) => [r.email!.trim().toLowerCase(), r]));
for (const r of rows) {
  const u = r.username.trim().toLowerCase();
  const other = byEmail.get(u);
  if (other && other.id !== r.id) cross.push(`  username @${r.username} (${r.id}) matches email of ${other.display_name} (${other.id})`);
}

let found = 0;
if (emailDups.length) {
  console.log("Duplicate emails after lower-case / trim:");
  for (const [k, list] of emailDups) {
    found += list.length;
    console.log(`  ${k}`);
    for (const r of list) console.log(line(r, r.email ?? ""));
  }
  console.log("");
}
if (phoneDups.length) {
  console.log("Duplicate phones after E.164 normalisation (+234…):");
  for (const [k, list] of phoneDups) {
    found += list.length;
    console.log(`  ${k}`);
    for (const r of list) console.log(line(r, r.phone ?? ""));
  }
  console.log("");
}
if (userDups.length) {
  console.log("Username clashes after lower-case:");
  for (const [k, list] of userDups) {
    found += list.length;
    console.log(`  ${k}`);
    for (const r of list) console.log(line(r, r.username));
  }
  console.log("");
}
if (badPhones.length) {
  found += badPhones.length;
  console.log("Phones that cannot be normalised to E.164 (Nigerian):");
  for (const r of badPhones) console.log(line(r, r.phone ?? ""));
  console.log("");
}
if (cross.length) {
  found += cross.length;
  console.log("Username / email overlaps between different accounts:");
  for (const l of cross) console.log(l);
  console.log("");
}

if (!found) {
  console.log("No login-identifier conflicts. Safe to run npm run db:migrate.");
  await sql.end();
  process.exit(0);
}
console.log("Fix the rows above, then run npm run db:migrate again (0015 will abort until these are unique).");
await sql.end();
process.exit(1);
