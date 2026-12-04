# AI features (Replicate)

AI in Safe Corridor **only suggests**. A person confirms anything that changes a manifest, raises or escalates an incident, or reaches an agency. Every form still works by hand. When AI is off, unavailable, slow or rate-limited, the screens show the normal manual form and a short message.

AI is **off by default** (`AI_PROVIDER=off`). With it off, no AI buttons, tabs or panels appear and nothing is sent anywhere.

## Switching it on (Coolify)

1. Create a Replicate API token at <https://replicate.com/account/api-tokens>. Add a spending limit on the Replicate billing page.
2. In Coolify → the app → **Environment Variables**, add the following. `docker-compose.yml` passes them to both the web and the worker containers:
   - `REPLICATE_API_TOKEN` = the token. Mark it as a secret.
   - `AI_PROVIDER` = `replicate`
3. Redeploy. Migration `0008_ai` runs on start. It is safe on an existing database, and it turns on pgvector only if the Postgres image has it (see below).
4. Sign in as the super admin and open **Admin → AI** (`/admin/ai`). Check the provider box shows `replicate` and no problems. Then turn off any feature you don't want; all of them are on once a provider is set.
5. Open a terminal on the web container in Coolify and run `npm run ai:backfill` once. It:
   - embeds parks, operators, vehicles and routes;
   - learns route profiles from past trips;
   - builds the first hotspot suggestions.

   The worker keeps all three up to date afterwards.
6. Try one feature from each area (see `docs/test-walkthrough.md`, "AI steps") and watch the **AI call audit** on `/admin/ai`.

To switch everything off again, set `AI_PROVIDER=off` (or remove it) and redeploy. Stored suggestions stay readable, and nothing new is sent.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `AI_PROVIDER` | `off` | `off`, `replicate`, or `mock`. Use `mock` only for tests and demos: it returns canned, deterministic answers and makes no network calls. `replicate` without a token behaves like `off`, and `/admin/ai` says so. |
| `REPLICATE_API_TOKEN` | — | Replicate token. Server-side only; never sent to browsers or written to logs. |
| `AI_VISION_MODEL` | `qwen/qwen3-7-plus` | Reads tickets, ID cards and vehicle documents. |
| `AI_TEXT_MODEL` | `qwen/qwen3-7-plus` | Report triage, agency brief, search parsing, the passenger assistant, and settlement explanations. |
| `AI_EMBED_MODEL` | `ibm-granite/granite-embedding-278m-multilingual` | Embeddings for park, operator, vehicle and route names. |
| `AI_ASR_MODEL` | `openai/whisper` | Speech to text for voice reports. |
| `AI_TIMEOUT_MS` | 60000 | Per-call limit (5000–300000). A call that runs over is cancelled on Replicate, and the form falls back to manual entry. |
| `AI_COST_TABLE` | — | Optional JSON that overrides the cost estimates, e.g. `{"qwen/qwen3-7-plus":{"inPerM":0.3,"outPerM":1.2}}`. |
| `REPLICATE_API_BASE` | `https://api.replicate.com/v1` | Change only for a proxy. |
| `DISABLE_PGVECTOR` | — | Set to `1` to ignore pgvector even when it is installed. |

A model id can be `owner/name` (official models run through the models endpoint) or `owner/name:version`. For a community model given without a version, the latest version is looked up automatically.

### Calls to Replicate

All calls go to `POST /v1/models/{owner}/{name}/predictions` with `Prefer: wait=60`. If the prediction is still running after that, the app polls `GET /v1/predictions/{id}` every second until `AI_TIMEOUT_MS`, then cancels it. Images and audio are sent inline as data URLs; nothing is uploaded to Replicate's file store.

These live calls are **not tested yet**: `REPLICATE_API_TOKEN` was not set on the build box. Request and response shapes are covered by tests against a stubbed HTTP layer. Run the walkthrough AI steps once after switching on.

## Why these models

- **Qwen3 7 Plus (`qwen/qwen3-7-plus`)** handles both vision and text:
  - It is an official Replicate model, so it is always warm, priced per token, and needs no version pin.
  - It reads printed and handwritten Nigerian tickets and ID cards well, and returns clean JSON.
  - It understands English, Pidgin, Hausa, Yoruba and Igbo well enough for intent detection and short replies.
  - Using one model for both jobs keeps setup and cost simple: about $0.28 per million input tokens and $1.10 per million output tokens. A ticket read costs roughly ₦1–₦3.
- **Granite Embedding 278M multilingual** (`ibm-granite/granite-embedding-278m-multilingual`) is small, cheap and multilingual. It gives 768-dimension vectors, which suit pgvector.
- **Whisper** (`openai/whisper`) works well on accented English and Pidgin, and costs about $0.0007 per second of audio. Voice reports are capped at 8 MB.

Any of these can be swapped through the env vars above. The prompts ask for strict JSON, and every answer is validated (zod) before anyone sees it.

## Features

Each feature has its own switch on `/admin/ai`. A feature runs only when `AI_PROVIDER` is not off **and** its switch is on.

| # | Feature | Where | What it does | Model | Status |
|---|---|---|---|---|---|
| 1 | Ticket snap | `/my-travels`; the passenger app (Tickets tab links to it); clerk boarding form at `/park/trips/:id` and the agent app | Reads a photo of a paper ticket and fills the form: name, park, operator, plate, date, seat, fare, ticket number. Matches park and operator names to ours, and suggests the trip (same plate, route and day). The person checks the values and saves. | vision + local match (+ embeddings) | Built |
| 2 | ID snap at boarding | Clerk boarding form | Reads name and NIN from a voter card, licence, passport or NIN slip. NIN stays optional. The ID type is shown as a note only, and "I saw the photo ID" is never ticked for the clerk. | vision | Built |
| 3a | Embeddings and fuzzy match | Ticket snap, CSV import, `npm run ai:backfill` | Embeds park, operator, vehicle and route names. The CSV import check adds "Did you mean …?" to unknown park and operator names, and flags near-duplicates on a dry run. | embeddings + local trigram | Built |
| 3b | Duplicate detection | `/admin/duplicates` (admins) | Lists likely duplicate vehicles (same or one-off plate), drivers (same NIN, licence or name in one operator) and passengers (same phone or NIN on a trip, shown as initials). Vehicles and drivers can be merged by a person, with an audit entry. Passengers are never merged, because manifests are legal records; a clerk can mark the extra seat as a no-show on an open manifest. | local only, **no provider call** | Built |
| 3c | Plain-words search | `/control/search`, and "Ask in plain words" on `/admin/audit` | Turns "open security incidents near Okene this week" into filters, shows the filters it used, then runs a normal permission-checked query. | text | Built |
| 4 | Report triage | Driver app and passenger app ("Report a problem", with optional voice), the clerk/control "Log incident" form | Suggests type, severity and a one-line summary. App reports land in `/control/reports`: nothing raises an alert until staff press **Log as incident** with their own type and severity. On the Log incident form the suggestion fills the selects for staff to accept or change. The suggestion is kept in the timeline as "AI triage suggestion". | text (+ Whisper for voice) | Built |
| 5 | Agency handoff brief | Incident page → AI assist | Drafts a short brief from only what a granted agency may see: type, severity, status, town-level place, vehicle, operator, route, passenger count while active, and the shareable timeline. Staff edit or regenerate it, then **Publish to agencies**. It is stored in the timeline as "AI brief" and shown to agency officers. | text | Built |
| 6 | Unusual movement | Control room trip list, drawer and AI strip | Learns each route's normal speed and stop pattern from past trips. Raises a **soft advisory** (not an alert) when a live trip is much slower or faster than usual on that stretch, or stopped where buses don't usually stop. Advisories clear themselves. | local statistics, **no provider call** | Built |
| 7 | Hotspot suggestions | `/admin/corridors/suggestions`, plus a bar on `/admin/corridors` | Clusters past security and accident incidents outside existing corridors (night-heavy clusters get night hours). An admin approves one to create a risk corridor, versioned and audited, or dismisses it. | local statistics, **no provider call** | Built |
| 8 | Arrival prediction | Control room drawer (staff only) | Median and 80th-percentile duration of past trips on the route, adjusted for the current pace. The public status page is unchanged (delayed, coarse window). | local statistics, **no provider call** | Built |
| 9 | Document expiry reading | `/console` vehicle edit and add | Reads the expiry date from an insurance or roadworthiness photo, fills the matching date field, and warns when the plate on the document differs. | vision | Built |
| 10 | Settlement anomaly flags | `/finance` "Unusual days" | Flags parks whose cash fares, or paid-then-cancelled bookings, on a day in the last week are far from their usual level (robust z-score; needs at least 7 days of history). **Explain** asks the text model for a short neutral explanation from the aggregate numbers only. | local statistics (+ text for Explain) | Built |
| 11 | Passenger assistant | Passenger app → Help tab | Answers "where is my bus?" in English, Pidgin, Hausa, Yoruba and Igbo from the passenger's **own** trips only, using the same delayed, town-level status as the public page. If the message sounds like a problem, it offers "Send report", which goes to triage (feature 4). It never sees other passengers' data. | text | Built |

### Skipped on purpose (client decisions)

- Live tracking for the public: the assistant and ETA keep the 30-minute delayed, town-level public view.
- An automatic FRSC manifest feed: briefs go only to agencies already granted on an incident, and only after a person publishes them.
- Embedding people (passenger or driver names) with the provider: duplicate detection for people is computed locally on the server, so names never leave it.

## Data sent to Replicate, per call

Before any text leaves the server, `maskPii()` runs on it:
- Nigerian phone numbers become `[phone …1234]`.
- 11-digit numbers (NIN) become `[number …8901]`, keeping the last 4.
- Emails become `[email]`.

The tests check the exact HTTP bodies for this.

| Feature | Sent | Never sent |
|---|---|---|
| Ticket snap | The ticket photo (downscaled to 1280 px JPEG), today's date | Account details, phone, other passengers |
| ID snap | The ID photo, today's date | Anything else. The photo is not stored unless the super admin turns on "Keep ID photos"; if they do, it is encrypted and deleted after the retention period |
| Document expiry | The document photo | Owner details |
| Embeddings | Park, operator, vehicle (plate, model, colour) and route names | People: no passenger or driver names, phones or NIN |
| Search | The typed question (masked), the list of trigger names (or audit action names) | Results; the query runs on our database |
| Triage | The report text (masked) or audio | Reporter identity, trip passengers |
| Voice | The audio clip (≤ 8 MB) | — |
| Agency brief | Incident type, severity, status, times, nearest town, vehicle plate/model/colour, operator, route, passenger count (while active), shareable timeline lines (masked) | Names, phones, NIN, next of kin, exact coordinates, internal notes, proximity alerts |
| Assistant | The passenger's message (masked) | Their trips and status: the reply about the bus is built on our server |
| Settlement Explain | Park name, day, metric, value, usual value | Fares of individuals, passenger data |

What we store about each call (`ai_calls`, shown on `/admin/ai`, deleted after 365 days):
- time, feature, model, provider;
- the kind of caller, plus the staff user id for staff;
- success, latency, estimated cost, and input/output size in characters;
- a short error code.

Prompts, images, audio and answers are **not** stored there.

## Guardrails in code

- **Fail soft.** `runAi()` never throws. It checks the provider, the feature switch and the per-user hourly limit (default 30; set on `/admin/ai`), then records the call. If it fails, the caller shows the manual form.
- **Labels.** Every suggestion carries an "AI suggested, check before saving" label, and fields filled by AI are highlighted. Snaps never overwrite text a person already typed.
- **Who can call.** `/api/ai/*` routes are same-origin only and need a signed-in user (staff, passenger account or passenger phone session). The feature must be on, the body is size-limited, and staff-only features check staff.
- **Retention.** `field_reports` and kept ID photos follow `RETENTION_DAYS` (90) and respect legal hold. Cleared movement advisories also follow it.
- **No automatic actions.** Duplicates are merged only by an admin's click, with server re-checks. Hotspots become corridors only on approval. Briefs reach agencies only when published. Reports become incidents only when logged by staff.

## pgvector

Migration `0008_ai` tries `CREATE EXTENSION vector`. If the extension is missing or not allowed, it logs a notice and continues: similarity is then computed in the app from the `real[]` column, which is fine for a few thousand rows. To use pgvector on Coolify, switch the `postgres` service image to one with pgvector **on the same major version** as now. `docker-compose.yml` uses `postgres:16-alpine`, so that is `pgvector/pgvector:pg16`; changing the major version needs a dump and restore. Then redeploy. The migration adds the `emb` column on the next start, and `npm run ai:backfill` fills it.

## Costs (rough)

| Call | Approximate cost |
|---|---|
| Ticket, ID or document read | 1,500–2,500 tokens ≈ $0.001 |
| Triage, search or assistant | ≈ $0.0003 |
| Agency brief | ≈ $0.001 |
| Voice report (30 s) | ≈ $0.02 |
| Embedding batch | ≈ $0.001 |

At 1,000 ticket or ID reads and 500 other calls a day, expect a few dollars a month. The "Last 7 days" table on `/admin/ai` shows the estimate. Treat it as a guide; the Replicate bill is the real number.
