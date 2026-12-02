/**
 * Break-glass: clear one account's two-step sign-in from the server shell (for the super admin, who has nobody above
 * them to reset it in the app). Usage inside the web container:  npx tsx src/db/reset-2fa.ts <username>
 */
import postgres from "postgres";

const username = (process.argv[2] ?? "").trim().toLowerCase();
if (!username) { console.error("usage: tsx src/db/reset-2fa.ts <username>"); process.exit(2); }
const sql = postgres(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/safecorridor", { max: 1, onnotice: () => {} });
const rows = await sql`update users set totp_secret_enc = null, totp_pending_enc = null, totp_enabled_at = null, totp_last_step = null, totp_recovery = null
  where username = ${username} returning id`;
if (!rows.length) { console.error(`[reset-2fa] no user '${username}'`); await sql.end(); process.exit(1); }
await sql`delete from sessions where user_id = ${rows[0].id}`;
await sql`insert into audit_log (actor_user_id, action, entity, entity_id, reason) values (null, '2fa_reset', 'user', ${rows[0].id}, 'reset from server shell')`;
console.log(`[reset-2fa] two-step sign-in cleared for '${username}'; their sessions are signed out`);
await sql.end();
