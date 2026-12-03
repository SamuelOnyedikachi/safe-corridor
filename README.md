# Safe Corridor

Road-trip tracking and emergency response for Nigerian passenger transport. Park clerks build a manifest with next of kin, vehicles report by tracker or driver phone, and control rooms see stops, detours, silence in risk corridors and panic alarms on a live map. Unacknowledged alarms climb from the operator room to the central 24/7 room, then to duty managers. Next of kin are messaged only when an emergency is confirmed.

This is the MVP. It is one Next.js app, one worker, and Postgres.

## What is in the MVP

| Area | Screens and features |
|---|---|
| Public | `/` trip-code lookup; `/status/SC-XXXXX` shows the nearest town and an arrival window. It is **30 minutes delayed and town-level only**, with no coordinates, plates or names. |
| Park clerk | `/park`: open boarding for a departure. `/park/trips/:id` covers the rest: <br>• add passengers (consent is required, NOK is required, a child needs a guardian seat) <br>• raise verification: L1 is set when the clerk calls the NOK, L2 is a phone OTP <br>• send an SMS ticket link to the NOK when the passenger has no phone <br>• boarded or no-show, and depart (enforces the operator's minimum level) |
| Control room | `/control` is a dark, map-first view. It has: <br>• a live feed over SSE <br>• alerts and trips rails, with search (`/` or Ctrl+K) <br>• chevron markers by state, route bands and risk-corridor overlays <br>• a trip drawer and ack countdowns |
| Incident | `/incidents/:id` shows the track map and a **hash-chained timeline** with a verified badge. Actions: acknowledge, confirm (sets legal hold and messages NOK), false alarm with a reason, hand to an agency (48-hour grant), notes, and close. |
| Manifest | `/trips/:id/manifest` is open to the operator's staff only. Central staff and the super admin can open it only during an active incident; an agency needs a grant. **Every view or denial is written to the audit log.** |
| Driver PWA | `/driver` shares location, and fixes are queued offline. **PANIC** has a 10-second cancel window and then sends a silent alarm. Cancelling needs a PIN; the duress PIN looks like a cancel but raises a silent high-severity alarm. |
| Passenger ticket | `/ticket/:id?t=…` shows a QR code for family status and a hold-3-seconds silent SOS. |
| Admin | `/admin/corridors`: draw risk corridors on the map, with severity, silence and stop thresholds, night-only hours, versioning and audit. <br>`/console`: routes (road geometry from the company map), vehicles with tracker IMEI, drivers with cancel and duress PINs. <br>`/admin/audit`: the audit log. |
| Worker | Runs every 10 s: <br>• escalation ladder <br>• signal-loss and long-stop rules <br>• SMS outbox through a `log` or `termii` driver <br>• NDPA retention: passenger PII and positions are deleted after 90 days unless under legal hold |
| Ingest | `POST /api/ingest/fix` for a tracker gateway; details below. |

Roles: `owner_admin`, `control_operator`, `park_clerk`, `driver`, `agency_officer`, `central_operator`, `corridor_admin`, plus the env-defined super admin.

## Maps: the company map first, a public fallback, Google as a toggle

The company map (CISTECH Map) is a **separate repo and service**. Safe Corridor reaches it only over HTTP, through `src/lib/map/*`. None of its code is copied here.

- **Style.** `GET /api/map/style` fetches `MAP_STYLE_URL` (default `$MAP_API_URL/api/maplibre-style`) server-side with `MAP_API_KEY` as `X-API-Key`, so the key never reaches browsers. `?variant=dark` recolours it into the control-room palette.
- **Fallback.** If the company map is unreachable, the server serves `MAP_FALLBACK_STYLE_URL` (public OpenFreeMap / OSM), and the browser falls back to it too. A banner says so. The app keeps working.
- **Routing.** Saved routes use the company map's `/api/route`, simplified to about 55 m to keep the live feed small. If routing fails, the route falls back to a straight line, and the admin is told.
- **Search.** `/api/map/search` uses the company map, falling back to a built-in list of 52 Nigerian towns.
- **Google.** Only when `GOOGLE_MAPS_ENABLED=true` and `GOOGLE_MAPS_BROWSER_KEY` are set, and only for staff. It is a **separate view** (satellite/hybrid) toggled at the bottom-left of the map. Google content is never mixed into the MapLibre map, per Google's terms. Restrict the key by HTTP referrer and set daily quotas.

## Run locally

Needs Node 24 and Postgres 16 or 17.

```bash
cp .env.example .env     # fill DATABASE_URL, SUPER_ADMIN_PASSWORD, DATA_ENCRYPTION_KEY=$(openssl rand -hex 32), INGEST_SHARED_SECRET, MAP_*
npm ci
npm run db:migrate
npm run db:seed:demo     # base seed + demo data (DEMO_RESET=1 to rebuild)
npm run db:seed:reference  # optional: load the shipped Hercules-derived parks, operators, fleet and routes (idempotent)
npm run dev              # http://localhost:3000
npm run worker           # second terminal: alarms, escalation, SMS
npm run simulate -- --detour SC-7KQ2M   # optional: move demo vehicles; push one off-route
```

To run the company map locally, run its repo on port 3847 and set `MAP_API_URL=http://localhost:3847` and a key it accepts. Without it, the app uses the OSM fallback.

Checks: `npm run typecheck`, `npm test` (needs `.env.test` pointing at a database whose name contains `test`), `npm run build`, and `npm run shots` (Playwright screenshots, needs Chrome).

### Demo accounts (when `SEED_DEMO=true`)

The demo password for every demo account is `Demo-Pass-2026`, or `DEMO_PASSWORD` if set. Drivers' cancel PIN is `1234` and duress PIN is `9999`.

| Username | Role |
|---|---|
| `central.desk` | Central 24/7 room (all operators) |
| `sunrise.control` / `sunrise.admin` / `sunrise.clerk` | Sunrise Motors operator room, admin, park clerk |
| `eastline.admin` / `eastline.clerk` | Eastline Transport. It has no control room, so central owns its alarms |
| `frsc.officer` | Agency; sees only incidents handed to it |
| `corridor.admin` | Draws risk corridors |
| `driver.yusuf`, `driver.emeka`, … | Driver PWA |

Demo operators and people are fictional. The seed includes:

- 6 trips on Lagos–Enugu, Abuja–Kaduna, Lagos–Ibadan, Enugu–Lagos and Enugu–Abuja
- an **unacknowledged panic** on Abuja–Kaduna, which escalates live when the worker runs
- an acknowledged signal-loss alarm on Benin–Ore
- 4 risk corridors

## Deploy on Coolify (sc.beuden.com.ng)

1. **DNS.** Add an `A` record for `sc.beuden.com.ng` pointing to the Coolify server, which should be in Nigeria: Lineserve or MTN Cloud, per the plan.
2. **Create the resource.** In Coolify, choose **New resource → Docker Compose**, from this Git repo or from the uploaded zip pushed to a repo. Coolify reads `docker-compose.yml`. It defines three services: `web`, `worker` and `postgres:16-alpine` with a volume.
3. **Set environment variables** (see the table below).
   - Required: `SUPER_ADMIN_PASSWORD`, `DATA_ENCRYPTION_KEY`, `INGEST_SHARED_SECRET`, `POSTGRES_PASSWORD`, `MAP_API_URL`, `MAP_API_KEY`.
   - Set `SEED_DEMO=true` only for the demo instance.
4. **Domain.** On the **web** service, set the domain to `https://sc.beuden.com.ng` and the port to `3000`. Coolify/Traefik issues TLS. The live feed is plain SSE, so no WebSocket config is needed. If a proxy buffers, the app already sends `X-Accel-Buffering: no`.
5. **Deploy.** The `web` container runs migrations, the idempotent seed, and then `next start`. The health check is `GET /api/health`, which returns db status and company-map status. The worker starts after web is healthy.
6. **Sign in.** Go to `https://sc.beuden.com.ng/login` as `SUPER_ADMIN_USERNAME`. With the demo seed, use the demo accounts.
7. **Back up.** Keep `DATA_ENCRYPTION_KEY` in a password manager. **Losing it makes stored passenger data unreadable.** Schedule Postgres backups in Coolify.

The image follows the Mary League patterns: `node:24-bookworm-slim` multi-stage, `tini`, `/bin/sh /entrypoint.sh` copied with `--chmod=755`, LF line endings enforced by `.gitattributes`, and `curl` used for the health check.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres URL. Compose builds it from `POSTGRES_PASSWORD`. |
| `APP_URL` | yes | Public URL, used in SMS ticket links. |
| `SUPER_ADMIN_USERNAME` / `SUPER_ADMIN_PASSWORD` | yes | Created on first boot. The password must be 10+ characters. |
| `DATA_ENCRYPTION_KEY` | yes | 64 hex characters. AES-256-GCM for names, phones and NOK; also the HMAC key for lookups and ticket tokens. |
| `INGEST_SHARED_SECRET` | yes | Tracker gateway auth, sent as the `X-Ingest-Secret` header. At least 16 characters; shorter values switch ingest off (503). |
| `TRUSTED_PROXY_HOPS` | no | Default 1 (Coolify/Traefik). How many proxies sit in front of the app; the client IP is read that many entries from the right of `X-Forwarded-For`, so a forged header cannot dodge rate limits. |
| `MAP_API_URL` / `MAP_API_KEY` | recommended | Company map base URL and key, server-side only. |
| `MAP_STYLE_URL` | no | Overrides the style URL. Defaults to `$MAP_API_URL/api/maplibre-style`. |
| `MAP_FALLBACK_STYLE_URL` | no | Public OSM style. Defaults to OpenFreeMap Liberty. |
| `GOOGLE_MAPS_ENABLED` / `GOOGLE_MAPS_BROWSER_KEY` | no | Staff-only Google view. |
| `SMS_DRIVER` | no | `log` (default; prints to the worker log) or `termii`. |
| `TERMII_API_KEY` / `TERMII_SENDER_ID` | with termii | SMS provider. The sender ID must be registered with Termii and NCC. |
| `CENTRAL_DUTY_PHONE` | no | Phone of the central room tenant, used for pages. |
| `SEED_DEMO` / `DEMO_PASSWORD` | no | Demo data. |
| `PUBLIC_DELAY_MINUTES` | no | Default 30. Public (signed-out) map and status delay. Staff see their own vehicles live. |
| `DEMO_TIME_SCALE` | no | Default 5. Speed-up for demo trips added with the Demo button on the home map. |
| `SEED_ON_START` | no | Default true. The web server re-runs the idempotent base seed (platform tenant, super admin) at startup. |
| `RETENTION_DAYS` | no | Default 90. |
| `WORKER_TICK_MS` | no | Default 10000. |
| `DEFAULT_ACK_SECONDS` | no | Default 120 (30–1800). Acknowledge timer for operators that have not set their own. |
| `ESCALATE_TO_CENTRAL` / `PAGE_MANAGERS` | no | Default true / true. Escalation ladder steps 1 and 2. |
| `ESCALATION_REMINDER_MINUTES` | no | Default 5 (1–120). Reminder interval after managers are paged. |
| `REQUIRE_2FA` | no | Default false. When true, admins and control-room staff must set up two-step sign-in. |
| `OVERDUE_PERCENT` | no | Default 150 (110–400). A departed trip that is not yet arrived raises an overdue incident after this percentage of the route's expected time. |
| `REFERENCE_SEED_DIR` | no | Optional path to CSV files for `npm run db:seed:reference`. Defaults to `data/seed/` in the repo. |

Every value above from `PUBLIC_DELAY_MINUTES` down can also be changed by the super admin on **Admin → Platform settings** without a redeploy. A saved value overrides the environment; clearing it goes back to the environment value. Blank, invalid or out-of-range values (for example `PUBLIC_DELAY_MINUTES=` or `0`) always fall back to the default, so a typo cannot make the public map live or switch retention off. The Termii API key stays in the environment only.

## Admin foundations

- **Organisations** (`/admin/orgs`): the super admin creates transport operators, motor parks, fleets and agencies, chooses who answers each operator's alarms (its own control room, the central 24/7 room, or auto), and can suspend or reactivate an organisation. Staff of a suspended organisation lose its roles at once; records are kept. Operator admins see and edit only their own organisation, including its alarm rules (ack timer, long stop, silence, off-route buffer, minimum verification).
- **Staff accounts** (`/admin/staff`): create an account with a temporary password (shown once), give roles per organisation, reset a password (signs the person out everywhere), suspend or reactivate. People must choose their own password at first sign-in. Operator admins can only hand out operator admin, control operator and park clerk roles inside their own organisation, and can only manage people who work only for them. Central, corridor admin and agency roles are given by the super admin.
- **Fleet & routes** (`/console`): edit and retire routes (including a naira fare), vehicles (plate, tracker IMEI, papers, chassis, colour, year, fleet status), drivers (licence expiry, blood group, encrypted NIN and NOK, cancel and duress PIN reset, password reset) and operator parks. Retired items keep their history but cannot be picked for new trips. The shared national park list is under **Motor parks**.
- **Platform settings** (`/admin/settings`, super admin): public delay, default ack timer and escalation ladder, overdue percentage, SMS provider and sender ID, retention days, two-step sign-in requirement.
- **My account** (`/account`): change password (signs out other devices), name and phone, sign out other devices, and two-step sign-in (see below).
- Every change above is written to the audit log (`/admin/audit`) with the actor, IP and a short reason.

## Map tools, advisories and landmarks

All of this runs in our own code on our own data. The company map supplies only the base style, tiles and geocoding (with the OSM fallback); switching map providers changes nothing below.

- **Map toolkit** (`src/components/map/MapToolkit.tsx`, model in `src/lib/mapTools.ts`), in the control room and on Admin → Risk zones & advisories:
  line, polygon, freehand, text label, fence / barricade / pin markers, seven colours; select, drag points, drag a midpoint to add one, delete;
  undo / redo (Ctrl+Z, Ctrl+Shift+Z); measure distance and area; GeoJSON import and export; drawings kept in the browser between visits.
  Keyboard: V select, L line, P polygon, F freehand, T text, M marker, D distance, A area, Enter finish, Esc cancel.
- **Mark an area**: type a state, LGA or town and its outline is added to the drawing. The outlines are the OCHA Nigeria COD-AB boundaries
  (37 states incl. FCT, all 774 LGAs, 714 named settlements; HDX, licence CC BY-IGO 3.0), simplified and shipped in the repo
  (`src/lib/areas/nigeria-areas.json`, rebuilt with `node scripts/build-areas.mjs <folder>`). Towns are points in that dataset, so a town
  becomes a circle (5 km by default, adjustable). Outlines keep the largest ring of each area, so small islands are left out.
- **Live advisories** (roadblock, flooding, road closed, roadworks, security, other): drawn with the toolkit, with severity, an end time and a
  public/staff-only switch. Staff see the full drawing live on the control room and the live map. The public sees only the type, the title,
  the nearest towns and a point rounded to about 2 km, never the drawing or the staff notes. Every create, edit and end is audited.
- **Risk zones** (the old “risk corridors”) are now drawn or marked with the same toolkit and can be as detailed as an LGA outline (up to 1,500 points).
- **Landmarks** (`/admin/landmarks`): police, hospitals, FRSC and fuel stations. Add and edit by hand, or import a CSV / GeoJSON file
  from an open dataset; the source and licence must be given and are stored on each row. Imported rows start unverified.
  The demo seeds only invented landmarks named “DEMO …”, which are removed with the demo data. No real facility list is shipped.
- **Nearest help** on every alert: the two closest police, hospital, FRSC and fuel landmarks within 120 km (straight-line distance), with a call button.
- **Incident replay**: the trail around the alert (2 hours before until 30 minutes after it closed), cleaned (out-of-order, duplicate and
  impossible-speed fixes removed), snapped to the route where it is on it, off-route stretches in red, with a play button and time scrubber.
- **Detour rule**: off-route alarms now need at least two fresh fixes beyond the route buffer spanning at least a minute (`src/lib/trail.ts`),
  checked on each fix and again by the worker, so a single GPS glitch no longer raises an alarm.

## Schedules, departures and reports

- **Schedules** (`/admin/schedules`, operator admins and park clerks for their own operator, super admin for all): a route, a vehicle,
  optionally a driver and a park, a departure time (WAT), the weekdays it runs and a date range. The worker creates the trips for today
  and tomorrow every 5 minutes (and at once when a schedule is saved). Creation is idempotent: one trip per schedule per day, even with two workers.
  A departure more than an hour in the past is not created. Editing or pausing a schedule removes its future trips that have not started
  and have no passengers, then recreates them; trips with passengers are left for the park to handle.
- **Departures board** (`/departures`): today's departures in time order with operator, vehicle, driver, seats sold and status
  (on time, boarding, delayed, late, departed, cancelled). Park clerks, operator admins and control operators can post a delay with a reason,
  clear it, swap the vehicle, or cancel with a reason; the central room sees all operators read-only. “Board view” is a large-type screen
  for a park TV; it refreshes every 20 seconds. Every change is audited.
- **Reports** (`/reports`, operator admins for their own fleet, central and super admin for all): trips, departures on time (within 15 minutes),
  average departure delay, cancellations, passengers boarded, trips per day; alarms by trigger, false-alarm rate, median and 90th-percentile
  time to acknowledge, missed ack deadlines, escalations and hotspots grouped by nearest town; a per-route table.
- **CSV exports** (`/api/reports/trips.csv`, `alarms.csv`, `hotspots.csv`, and `audit.csv` for the super admin), with `from`, `to` (YYYY-MM-DD, WAT) and
  `operator` parameters. They contain no passenger names or phone numbers and no coordinates (alarms are given by nearest town); the audit export
  leaves out IP addresses. Cells that start with `=`, `+`, `-` or `@` are prefixed so spreadsheets do not run them. Every export is audited.

## Two-step sign-in and security

- **Two-step sign-in (TOTP).** Anyone can turn it on in **My account**: scan the QR code with Google Authenticator, Microsoft Authenticator or Authy, confirm one code, and keep the 10 recovery codes shown once. Other devices are signed out when it is turned on. After the password, sign-in asks for the 6-digit code at `/login/2fa` (5 tries per 10 minutes; a code cannot be used twice). A recovery code works once instead of the app code.
- **Required for admins and control rooms.** When the super admin turns on *Require two-step sign-in* in Platform settings (or `REQUIRE_2FA=true`), the super admin, operator admins, control operators, central operators, corridor admins and agency officers are sent to My account until they set it up, and their API calls and actions are refused until then. Park clerks and drivers are not forced (shared phones at the park), but can opt in.
- **Lost phone.** The super admin resets it under **Admin → Staff** (needs a reason; the person is signed out). For the super admin's own account, run `npx tsx src/db/reset-2fa.ts <username>` inside the web container (`npm run user:reset-2fa -- <username>` locally).
- **Secrets at rest.** TOTP secrets are encrypted with `DATA_ENCRYPTION_KEY` (AES-256-GCM); recovery codes are stored only as HMACs.
- **Security review.** See `SECURITY-REVIEW.md` for the Phase 4 review, what was fixed and what is left.

## Tracker ingest

```http
POST /api/ingest/fix
X-Ingest-Secret: <INGEST_SHARED_SECRET>
Content-Type: application/json

{ "device": "<IMEI>", "fixes": [ { "at": "2026-12-01T08:00:00Z", "lat": 6.83, "lon": 3.64, "speed": 72, "heading": 80, "event": "sos" } ] }
```

- Batches of up to 500 fixes are accepted, so a tracker can flush its backlog after a dead zone.
- Fixes older than the vehicle's last fix, more than 5 minutes old, or stamped more than 2 minutes in the future are stored as **late**. They never move the vehicle back in time and never raise route-deviation alarms.
- `event` values map to alarms: `crash`/`accident`, `sos`/`alarm`/`panic`, and `powercut`/`tampering`/`jamming`.
- The planned standard tracker is the Teltonika FMC130. Its TCP protocol is decoded by a gateway (Traccar or flespi) that forwards to this endpoint. The gateway itself is not in this repo.

## Decisions taken for the MVP

These were taken without the owner, per the instruction to go with recommendations.

- **No Redis and no WebSocket.** The worker polls Postgres, and live updates use SSE every 3 s. This means fewer moving parts on Coolify. Add Redis or pub-sub when there are more than about 200 concurrent control-room screens.
- **No PostGIS.** Geometry (point-to-route distance, point-in-polygon, simplification) is plain TypeScript (`src/lib/geo.ts`), so stock `postgres:16-alpine` works. Move to PostGIS when there are thousands of live vehicles.
- **Alarms are deduplicated** per vehicle and trigger while an incident is active. Repeats are added to the timeline.
- **The incident timeline is a SHA-256 hash chain over canonical JSON.** Any edit is detected and shown as "Chain broken".
- **The operator room owns alarms** when the operator has control operators. Otherwise the central room owns them from the start. Panic and duress alarms are silent.
- **Next-of-kin SMS is sent only on confirm.** It has no coordinates and gives the operator's phone number.
- **The super admin is break-glass.** They see all trips, but manifests only during an active incident, and every view is logged.
- **Public status** is 30 minutes delayed, town-level, and shows an arrival window rounded to the hour.
- **Fonts are system fonts.** Google Fonts are not fetched at build time.
- **Sessions** are httpOnly cookies lasting 12 hours, with argon2id passwords. Logins are rate-limited at 10 per 10 minutes per IP and 8 per 10 minutes per username. Responses carry a Content-Security-Policy, HSTS (production), COOP and the usual nosniff/frame headers.


## Fares, motor parks, compliance, messaging and the passenger directory

- **Fares and revenue.** Route, schedule and trip fares, and each passenger's fare paid, are stored as integer kobo (100 kobo = ₦1). Forms and CSV uploads accept naira (for example `45000` means ₦45,000 and is stored as 4,500,000 kobo). Payment method is cash, transfer or card, with an optional receipt reference. There is no payment gateway. `/reports` shows a revenue total, a breakdown by payment method, and a **Revenue CSV** that has trip totals and method counts only — no names, phones or seats.
- **Motor parks.** Parks may belong to one operator or to the shared national list (`tenant_id` is null). Zone is filled from the state (NC, NE, NW, SE, SS, SW); aliases such as "south west" are accepted. Trip and route pickers show the shared list plus that operator's own parks. The staff control-room map plots park points. The public map may show a park's name, coordinates, and at most its state or zone; nothing else new (vehicles, seats, messages) is added to the public feed.
- **Vehicle and driver compliance.** Vehicles carry chassis, colour, year, insurance and roadworthiness expiry, and a fleet status (active, maintenance, decommissioned). Drivers carry licence expiry, an encrypted NIN with a verified flag, blood group, and encrypted next-of-kin name and phone. `/reports` lists expired or unverified items and a compliance score. A missing date is treated as unknown, not expired. Operators can turn on **block departures when papers or a licence have expired** (`blockExpiredDocs` on the organisation; off by default). That check runs on `departTrip` and when scheduled trips are created. Maintenance or decommissioned vehicles cannot depart even when the rule is off.
- **Two-way driver messaging.** The control room can write to one driver, every driver on a route, or every driver of an operator. Each recipient gets their own row; a `threadId` groups a broadcast. Drivers read and reply in `/driver`. Read receipts are stored. Delivery is polled on the driver app (and included in the staff live snapshot); optional SMS fallback uses the existing outbox. Messages tied to an incident are appended to that incident's hash-chained timeline. Composing a message is audited.
- **Passenger directory** (`/passengers`). Access is scoped: platform admins and the central room see all passengers; an operator's staff see passengers on their own trips; a park clerk who is not also an operator admin sees only passengers who travelled through that operator's parks; a security-agency officer sees only passengers on an incident handed to their agency, and only while that handoff is still open (the incident is open, acknowledged or confirmed, and the grant has not expired). There is no browsable public list. NIN and next of kin are encrypted at rest and masked in the directory. Every search and profile view is written to the audit log.
- **Passenger self-service** (`/my-travels`). A passenger signs in with a phone OTP (the same OTP/SMS path as elsewhere, purpose `passenger_login`) and can add a travel they took through a park that does not register manifests with us (park, operator, plate, date, seat, optional NOK). The record is marked self-reported until park or operator staff confirm or reject it (audited). Confirmation is an attestation; it does not invent a trip. Agencies do not see self-reports. Endpoints are rate-limited. Self-added travels follow the same retention window as other passenger PII (`RETENTION_DAYS`, default 90 days) unless a legal hold applies.
- **CSV / .xlsx import** (`/admin/import`). One Import panel per record type: download a template, upload a file, preview a dry-run with per-row errors, then commit. Upserts are idempotent on a natural key (park name + state for the shared list, plate + operator, username or phone for staff, origin + destination + operator for a route, and so on). Staff and driver files must not contain a password or PIN column; new accounts receive a one-time temporary password, shown once after commit, and must change it at first sign-in. Super admins and operator admins can import; operator admins are limited to their own organisation and cannot create operators.
- **Reference seed.** `npm run db:seed:reference` loads the CSVs shipped in `data/seed/` through the same import path. It is idempotent and safe to run against production. It does not seed passenger personal data. The files were extracted from a survey of a reference deployment: 46 parks, 12 operators, 6 vehicles (only the first six operators have a fleet in the source), 6 drivers (no phone, NIN or NOK; licence expiry empty), 6 routes, and 1 confirmed route stop (Old Market Park, Lokoja, sequence 1 on Garrison Park → Utako Motor Park, note "For Passengers to eat"). Fields the source site left blank are left blank — the seed does not invent LGA, address, manager, chairman, capacity, hours, notes, facilities, operator phone or email, chassis or tracker IDs. Vehicle insurance and roadworthiness expiry values of `2026-12-31` are kept as they appeared in the source. Route fares in the CSV are naira and are converted to kobo on import. Because the routes file has no operator column, the seed applies each of the six corridors to every active operator. Stops without an operator column are applied to every matching origin → destination route.

## Known gaps (next steps)

- **Tracker gateway.** There is no Teltonika/Queclink decoder in this repo yet. Run Traccar or flespi and forward to `/api/ingest/fix`.
- **Native Android app.** Not built. The driver PWA works, but background GPS on Android needs a native or TWA wrapper with a foreground service.
- **NIN (L3) verification.** Needs a licensed provider (for example Prembly/Dojah/VerifyMe) and a DPIA. The level exists but is not wired. Driver NIN can be stored encrypted with a verified flag, but nothing in this phase calls a verification API.
- **USSD or SMS panic** for passengers without smartphones. Not built.
- **SMS delivery.** The Termii driver is written but untested without a key; `log` is the default. There is no voice call-out yet.
- **Google view** is coded but untested without a key.
- **Agency room.** It is functional but minimal. There is no agency-wide dashboard or dispatch integration, and NTEM integration is deferred as decided.
- **Billing** (invoices, subscriptions, or a payment gateway) is not built. Fares and a revenue report are recorded in kobo, but money is not collected in the app.
- **CSP allows inline scripts** (Next.js hydration); moving to per-request nonces needs a proxy file and dynamic rendering everywhere.
- **Rate limits are in-process** and per container. Use a shared store if web scales beyond one container.
- **Self-service signup.** Operators are created by the super admin; there is no public signup (by design for now). There is no email, so temporary passwords are handed over in person or by phone.
- **Docker image** is not built on the dev box, which has no Docker daemon. `next build`, migrations, seed, tests and a full local run were verified.
- **No penetration test or DPIA yet.** Both are required before real passenger data.
