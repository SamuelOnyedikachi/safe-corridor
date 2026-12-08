# Safe Corridor architecture (hybrid)

The client chose a **hybrid** architecture: keep the Next.js application, the Node.js background worker and the PWAs,
add the Flutter mobile app from the client document, and enhance PostgreSQL with PostGIS and TimescaleDB, with Redis for
caching and distributed processing and WebSockets for real-time tracking. Every addition is **optional and detected at
runtime**, so a single small Coolify deployment keeps working and each piece can be scaled on its own later.

```mermaid
flowchart LR
  subgraph Clients
    W[Staff web<br/>control room, park, admin, finance]
    P[PWAs /app/driver /app/agent<br/>/app/passenger /app/agency /app/park]
    F[Flutter app /mobile<br/>driver, agent, passenger]
    T[Trackers<br/>Teltonika via Traccar/flespi]
    U[USSD gateway (stub)]
    G[Paystack / Monnify]
  end

  subgraph web["web container (npm start = tsx server.ts)"]
    N[Next.js 16<br/>pages, server actions, REST /api]
    WS[WebSocket /ws/live]
    SSE[SSE /api/live<br/>fallback]
  end

  subgraph worker["worker container (npm run worker)"]
    K[tick loop<br/>alarms, escalation, overdue,<br/>proximity alerts + SMS fallback,<br/>arrival + missing passenger,<br/>agency auto-feed, settlement,<br/>retention, outbox SMS]
  end

  R[(Redis — optional<br/>rate limits, pub/sub, cache)]
  DB[(PostgreSQL 16<br/>+ PostGIS geography + GiST — optional<br/>+ TimescaleDB hypertable positions — optional)]
  SMS[Termii SMS]

  W -- cookie session --> N
  P -- cookie session --> N
  F -- Bearer token /api/mobile/* --> N
  T -- X-Ingest-Secret /api/ingest/fix --> N
  U --> N
  G -- signed webhooks --> N
  W <-.-> WS
  W <-.-> SSE
  N --> DB
  K --> DB
  N -- publishLive --> R
  K -- publishLive --> R
  R -- subscribe --> WS
  K --> SMS
```

## Pieces and what happens without them

| Piece | Role | Without it |
|---|---|---|
| Next.js app (`web`) | All UI, server actions, REST for mobile, payment webhooks, ingest | — (required) |
| `server.ts` | Serves Next.js and the WebSocket endpoint `/ws/live` on one port (Traefik passes upgrades) | `npm run start:next` serves Next alone; clients use SSE |
| Worker | Timers and background jobs. Ticks every `WORKER_TICK_MS` (10 s) while someone watches the live map or something real is happening, otherwise every `WORKER_IDLE_TICK_MS` (60 s); see README "Load and tuning" | Alarms that depend on time (ack timers, overdue, proximity SMS fallback, missing passenger, settlement) do not run |
| PostgreSQL | System of record | — (required) |
| PostGIS | `ST_DWithin` on indexed `geography` columns for proximity and park radius | TypeScript geometry in `src/lib/geo.ts` (same results, fine for hundreds of live vehicles) |
| TimescaleDB | `positions` as a hypertable (compression/retention-friendly) | Plain table with the existing indexes |
| Redis | Shared rate limits, live pub/sub between worker and web containers, small caches | In-process limits per container; WebSocket clients refresh every 3 s |
| WebSocket | Push snapshots to control rooms on every live event | SSE every 3 s (automatic fallback in the browser after two failed WebSocket attempts) |
| AI provider (Replicate, optional) | Suggestions only: ticket/ID/document reading, report triage, agency briefs, plain-words search, passenger assistant (see `docs/ai.md`). Called from the web server and the worker through `src/lib/ai`; statistical features (movement, ETA, hotspots, duplicates, settlement flags) run locally | `AI_PROVIDER=off` (default): no AI UI, every form is manual |
| pgvector (optional) | Nearest-neighbour search over name embeddings | Similarity computed in the app from a `real[]` column |
| Flutter `/mobile` | Native driver (background GPS, offline queue), agent and passenger | The PWAs at `/app/<slug>` cover the same flows |

## Live data path

1. A fix arrives (tracker ingest, driver PWA `/api/driver/fix` batches, Flutter offline queue) or something changes (incident, departure, message).
2. The code calls `publishLive()` (`src/lib/bus.ts`): Redis `PUBLISH sc:live` when `REDIS_URL` is set, otherwise an in-process emitter.
3. `server.ts` listens (`onLive`), debounces 400 ms, and sends each connected socket a fresh **scope-checked** snapshot (`liveSnapshot(viewer)` — the same function the SSE route uses), so no event ever carries data the viewer may not see.
4. WebSocket security: cookie auth only from the same origin (blocks cross-site WebSocket hijacking), bearer tokens for mobile, staff only, max 6 sockets per user, the session is re-checked every 60 s, 4 KB max inbound frames (the feed is one-way).

The public map never uses this feed; it keeps its 30-minute delay and town-level detail, and never shows proximity data.

## Data protection rules the architecture keeps

- Manifests are incident-scoped for agencies; the CisTech read mode (`incident_only` default / `always`) applies only to the super admin and central room; every view is audited.
- Names, phones, NIN and next of kin are AES-256-GCM encrypted; NIN also has an HMAC hash for lookups; screens show masked values.
- Retention 90 days (bookings, payment raw payloads and sealed manifest PDFs included; the SHA-256 of a sealed manifest is kept).
- Redis holds no personal data (counters, event notifications and cache keys only) and runs without persistence.

## Scaling path

- More control-room screens: set `REDIS_URL`, run more `web` replicas (WebSocket fan-out works through Redis).
- More vehicles: switch to `docker-compose.hybrid.yml` (PostGIS + TimescaleDB); proximity and park-radius queries move into the database automatically.
- Heavier background work: the worker is stateless between ticks; split jobs into separate worker services by `step` if needed.
- Native features (background GPS, push): build the Flutter app from `/mobile` (see `mobile/README.md`).
