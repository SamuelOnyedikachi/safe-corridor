# Safe Corridor security review (Phase 4, December 2026)

Scope: the web app (Next.js server actions and API routes), the worker, the database schema and the deployment
headers, as of the Phase 4 commit. This is an internal code review, not a penetration test. A professional test and a
DPIA are still required before real passenger data is processed.

## Fixed in this phase

| # | Finding | Risk | Fix |
|---|---|---|---|
| 1 | No second factor for admins and control rooms. A phished or reused password gave full access to live vehicle positions and manifests. | High | TOTP two-step sign-in (RFC 6238) with replay protection, 10 single-use recovery codes, encrypted secrets, and a platform switch that forces it for admin and control-room roles. Super admin reset with reason; shell break-glass for the super admin. |
| 2 | Open redirect: the `next` parameter after sign-in and password change accepted `/\evil.example` and similar forms that browsers treat as another host. | Medium | `safeNext()` allows only local paths and rejects `//`, backslashes and control characters. |
| 3 | Client IP was the **leftmost** `X-Forwarded-For` entry, which the client controls. Every rate limit (login, ticket lookup) could be bypassed by sending a new fake address each time, and audit IPs could be forged. | High | `pickClientIp()` reads the entry appended by our own proxy, counted from the right (`TRUSTED_PROXY_HOPS`, default 1). |
| 4 | Driver JSON endpoints (`/api/driver/fix`, `panic`, `cancel`) are cookie-authenticated and had no cross-site check. `SameSite=Lax` blocks most cases, but not same-site sibling apps on the shared parent domain. | Medium | `sameOrigin()` check (Origin, or Sec-Fetch-Site) on all three; the demo endpoint uses the same helper. |
| 5 | Cancel PIN could be brute-forced from a stolen driver session (4–6 digits, unlimited tries) to silence a panic alarm. | High | 5 tries per 10 minutes per driver. The duress PIN is still checked first and never limited, so a coerced driver can always raise it. |
| 6 | Passenger OTP SMS could be sent without limit: SMS cost and harassment of a number. | Medium | At most 3 codes per phone per 10 minutes, counted in the database so it survives restarts. |
| 7 | The in-memory rate-limit map never forgot keys, so many distinct keys could grow memory without bound. | Low | Expired windows are swept every minute (or when the map passes 20,000 keys). Successful sign-in clears the username counter. |
| 8 | A short `INGEST_SHARED_SECRET` (e.g. `test`) was accepted, letting anyone post tracker fixes or crash/SOS events. | Medium | Ingest refuses to run (503) unless the secret is at least 16 characters. |
| 9 | No Content-Security-Policy, HSTS or COOP headers. | Medium | CSP (self + map/Google hosts, no objects, `frame-ancestors 'self'`, `form-action 'self'`), HSTS one year in production, COOP same-origin. |
| 10 | Coordinates, speed and heading from the driver phone, SOS ticket and tracker were not range-checked. | Low | Latitude, longitude, speed (0–400 km/h) and heading (0–360) are validated. |
| 11 | Ticket SOS endpoint had no request limit. | Low | 10 per 10 minutes per address; the error message points to 112. |
| 12 | Users who must change their password could still call API routes and server actions until they did. | Low | `getActiveViewer()` returns no viewer while a forced password change or required two-step set-up is pending; all staff API routes and actions use it. |
| 13 | A tracker fix stamped in the future made later real fixes "late", silencing deviation alarms (found in Phase 2). | High | Fixes more than 2 minutes in the future are stored as late and never move the trip. |
| 14 | CSV exports could carry spreadsheet formulas from user-entered names (found in Phase 3). | Medium | Every CSV cell starting with `=`, `+`, `-`, `@`, tab or CR is prefixed with `'`. Exports have no phone numbers, names of passengers, coordinates or IP addresses. |

## Checked and found sound

- **Passwords**: argon2id, timing-safe handling of unknown usernames, 10+ character minimum, all sessions revoked on reset or suspension.
- **Sessions**: random tokens stored hashed, httpOnly, `SameSite=Lax`, `Secure` on https, 12-hour expiry.
- **Server actions**: Next.js checks Origin against Host for every action; each action re-checks the viewer's role and tenant.
- **Tenant isolation**: every staff query is filtered by `tenantIdsWith()` for the viewer's roles; reports and CSVs use the same scope; the audit CSV is super admin only.
- **PII**: names, phones and next-of-kin are AES-256-GCM encrypted; lookups use HMACs; the public map is delayed and coarse.
- **Incident timeline**: SHA-256 hash chain; edits are detected.
- **SQL**: Drizzle and parameterised `sql` templates only; no `sql.raw` with user input.
- **XSS**: React escaping everywhere; the only `dangerouslySetInnerHTML` uses are a constant service-worker bootstrap and a vehicle SVG built from internal constants.

## Left open (accepted for now)

- CSP allows `'unsafe-inline'` scripts because Next.js hydration needs them without per-request nonces.
- Rate limits are per process; a second web container would need a shared store.
- Temporary passwords (word-number-word) are short-lived and must be changed at first sign-in, but are weaker than a random 16-character string; hand them over privately.
- Username-based login limiting means someone can slow a known username's sign-in for 10 minutes (lock-out is temporary and IP limits still apply).
- TOTP is the only second factor; there are no WebAuthn/passkeys yet.
- No automated dependency audit in CI (there is no CI in this repo yet). Run `npm audit` before each deploy.
- No penetration test or DPIA yet.
