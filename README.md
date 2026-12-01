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
| `INGEST_SHARED_SECRET` | yes | Tracker gateway auth, sent as the `X-Ingest-Secret` header. |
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

## Tracker ingest

```http
POST /api/ingest/fix
X-Ingest-Secret: <INGEST_SHARED_SECRET>
Content-Type: application/json

{ "device": "<IMEI>", "fixes": [ { "at": "2026-12-01T08:00:00Z", "lat": 6.83, "lon": 3.64, "speed": 72, "heading": 80, "event": "sos" } ] }
```

- Batches of up to 500 fixes are accepted, so a tracker can flush its backlog after a dead zone.
- Fixes older than the vehicle's last fix, or more than 5 minutes old, are stored as **late**. They never move the vehicle back in time and never raise route-deviation alarms.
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
- **Sessions** are httpOnly cookies lasting 12 hours, with argon2id passwords. Logins are rate-limited at 10 per 10 minutes per IP.

## Known gaps (next steps)

- **Tracker gateway.** There is no Teltonika/Queclink decoder in this repo yet. Run Traccar or flespi and forward to `/api/ingest/fix`.
- **Native Android app.** Not built. The driver PWA works, but background GPS on Android needs a native or TWA wrapper with a foreground service.
- **NIN (L3) verification.** Needs a licensed provider (for example Prembly/Dojah/VerifyMe) and a DPIA. The level exists but is not wired.
- **USSD or SMS panic** for passengers without smartphones. Not built.
- **SMS delivery.** The Termii driver is written but untested without a key; `log` is the default. There is no voice call-out yet.
- **Google view** is coded but untested without a key.
- **Agency room.** It is functional but minimal. There is no agency-wide dashboard or dispatch integration, and NTEM integration is deferred as decided.
- **Billing** (per vehicle, trip, passenger or contract) is not built.
- **Rate limits are in-process** and per container. Use a shared store if web scales beyond one container.
- **Multi-tenant self-service.** New operators are added by seed or SQL. There is no signup flow or user-management UI for clerks and control staff beyond drivers.
- **Docker image** is not built on the dev box, which has no Docker daemon. `next build`, migrations, seed, tests and a full local run were verified.
- **No penetration test or DPIA yet.** Both are required before real passenger data.
