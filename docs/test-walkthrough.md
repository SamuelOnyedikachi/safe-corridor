# Test walkthrough: boarding → incident → agencies → resolution → arrival → settlement

This script uses the demo accounts created by `npm run db:seed:demo`. **Every account uses the password you set in
`DEMO_ACCOUNT_PASSWORD`.** No password is written in this repo. Sign in with the email (or the username, which is the part
before `@`). Demo accounts never have to change their password, and the super admin can switch them all off in one click
(**Admin → Staff accounts → Disable all demo accounts**).

There is no email OTP anywhere in the app. Sign-in is a password (staff, optional two-step authenticator code), and passengers
can also sign in with a phone SMS code. If `REQUIRE_2FA=true`, staff demo accounts (admins and control rooms) will be asked to
set up an authenticator app at first sign-in.

## Set up (once)

1. In Coolify, open the resource → **Environment Variables**, add `DEMO_ACCOUNT_PASSWORD` (at least 10 characters).
   Optionally add `DEMO_CANCEL_PIN` and `DEMO_DURESS_PIN` (4–6 digits, different) for the demo drivers; otherwise the seed prints
   random PINs once. Save and **redeploy** so the containers get the variable.
2. Open the **web** container → **Terminal** and run `npm run db:seed:demo`. It prints the walkthrough trip code
   (`SC-DEMO-xxxx`, boarding at Garrison Park (demo)) and the two trips already on the road near Okene. Run it again at any time
   to reset the password, re-enable the accounts or create a fresh boarding trip after the previous one departed.
3. Keep `PAYMENT_PROVIDER=mock` for the walkthrough (payments complete on a local test page; no money moves).

## Demo accounts

| Email | Role | Use it for |
|---|---|---|
| `superadmin.sc@collab.name.ng` | Super admin (platform) | Platform settings, CisTech read mode, verification steps, staff, demo switch |
| `central.sc@collab.name.ng` | Central 24/7 room | Control room for all operators; Eastern Shuttle's alarms |
| `corridor.sc@collab.name.ng` | Corridor admin | Risk corridors and advisories |
| `finance.sc@collab.name.ng` | Finance | Fee ledger, daily settlement, statements CSV |
| `owner.sc@collab.name.ng` | Operator admin, Demo Corridor Lines | Operator rules, fleet, routes, own statements |
| `control.sc@collab.name.ng` | Control operator, Demo Corridor Lines | Operator control room, incidents |
| `clerk.sc@collab.name.ng` | Park clerk / boarding agent, Garrison | Boarding, ticket scan, departure (web `/park` or app `/app/agent`) |
| `parkmgr.sc@collab.name.ng` | Destination park manager, Utako | Arrivals and scan-out (`/app/park`) |
| `driver1.sc@collab.name.ng` | Driver, walkthrough trip (DEMO-101-SC) | Driver app `/app/driver` |
| `driver2.sc@collab.name.ng` | Driver, on the road near Okene (DEMO-102-SC) | Presses panic |
| `driver3.sc@collab.name.ng` | Driver, Demo Eastern Shuttle, ~2.5 km behind (DEMO-201-SC) | Receives the proximity alert |
| `nscdc.sc@collab.name.ng` | Agency officer, NSCDC | Agency app `/app/agency` |
| `police.sc@collab.name.ng` | Agency officer, Police | Agency app, dispatch and comms |
| `frsc.sc@collab.name.ng` | Agency officer, FRSC | Crash alerts |
| `nema.sc@collab.name.ng` | Agency officer, NEMA | Crash alerts |
| `passenger1.sc@collab.name.ng` | Passenger account (phone 0803 000 9101), riding the trip near Okene | Passenger app `/app/passenger`: ticket, SOS |
| `passenger2.sc@collab.name.ng` | Passenger account (phone 0803 000 9102), has a self-reported travel | `/my-travels`, passenger app |

All demo organisations, parks, vehicles, trips and people are fictional and marked as demo. They do not mix with real
operators: the walkthrough parks are "Garrison Park (demo)" and "Utako Motor Park (demo)".

The role apps are installable PWAs and are not linked from the homepage: open the link on a phone and use **Add to home screen**.

| App | Link |
|---|---|
| Driver | `https://sc.beuden.com.ng/app/driver` |
| Boarding agent | `https://sc.beuden.com.ng/app/agent` |
| Passenger | `https://sc.beuden.com.ng/app/passenger` |
| Agency | `https://sc.beuden.com.ng/app/agency` |
| Destination park | `https://sc.beuden.com.ng/app/park` |

Tip: use separate browsers or private windows for each account, so several people can be signed in at once.

## Step by step

| # | Stage | Account | Where | What to do | What you should see |
|---|---|---|---|---|---|
| 1 | Settings | superadmin | `/admin/settings` | Look at **CisTech manifest read** (default *incident only*) and **Verification steps** (each off / optional / required, minimum level). Leave the defaults or change one with a reason. | A notice explains the current read mode; changes are audited. |
| 2 | Walk-in boarding | clerk | `/park` → the `SC-DEMO-xxxx` trip | Add a passenger with NIN, tick "photo ID seen" and pick the ID type; add a second passenger **without** NIN; press **NOK confirmed** on one. | Both are added (a missing NIN never blocks). NIN shows masked. The checks done appear as green pills per passenger. |
| 3 | Online booking | anyone (signed out) or passenger app → **Book** | `/book` → the trip | Pick a seat on the seat map, fill name, phone, next of kin (NIN optional), agree, **Hold seat and pay** → on the test gateway press **Pay (test)**. | Booking confirmed, ticket link with a boarding QR. The seat is held for 10 minutes during payment. |
| 4 | Ticket scan | clerk | `/app/agent` → **Scan** | Scan the passenger's QR with the camera, or paste the ticket link and press **Enter**. | "Boarded". The trip view in the app lists the passengers. |
| 5 | Departure | clerk | `/park` → trip → **Depart now** | Depart. | The manifest is closed and locked; a PDF is sealed with its SHA-256 shown; `/api/trips/<id>/manifest.pdf` downloads it. Late changes are refused. |
| 6 | Live tracking | driver2 and driver3 (two phones) | `/app/driver` | Press **Start** to share location. | Vehicles move on the control-room map (WebSocket, SSE fallback). |
| 7 | Panic | driver2 | `/app/driver` | Press **PANIC**; let the 10-second countdown finish. (To test duress, cancel with the duress PIN instead of the cancel PIN: it looks cancelled but raises a silent duress alarm.) | "Alarm sent". |
| 8 | Proximity alert | driver3 | `/app/driver` | Wait up to ~10 seconds. | A red banner warns of an incident ahead; press **Acknowledge**. If nobody acknowledges within 2 minutes an SMS is sent. |
| 9 | Control room | control (operator room; central sees everything) | `/control` | Open the panic incident. | The incident shows **Nearby vehicles warned** (with acknowledged state) on the list and the map. Not on the public map. |
| 10 | Handle | control | `/incidents/<id>` | **Acknowledge**, write a call note, **Confirm**. | Timeline entries; on confirm, next of kin are messaged (no coordinates). Unacknowledged incidents escalate to central and managers. |
| 11 | Agencies | police (also nscdc) | `/app/agency` | The panic was fed automatically to Police and NSCDC (high severity, by state). Press **Acknowledge**. | Alert listed with trip and location; manifest available only while the incident is open. |
| 12 | Dispatch and comms | police | `/incidents/<id>` (web) | In the agency panel, dispatch a unit with an ETA, move it to *on scene*, post a message. Control can reply in the same thread. | Dispatch and messages appear for control and every agency on the incident, and in the timeline. |
| 13 | Resolve | control | `/incidents/<id>` | Write the outcome and press **Close**. | Incident closed; the hash-chained timeline shows every step. Agency access to the manifest ends. |
| 14 | Arrival | automatic, or parkmgr / clerk | `/app/park` → **Mark arrived** (or `/park` → trip → **Mark arrived**) | Arrival is automatic when the vehicle enters the destination park radius; park staff can also mark it. | Trip arrived (audited, noted on any open incident). |
| 15 | Scan-out | parkmgr | `/app/park` → **Scan out** | Scan each passenger's ticket as they leave. | "Scanned out" (`disembarked_at`). Passengers not scanned out 30 minutes after arrival raise one **missing passenger** incident. |
| 16 | Settlement | finance (or owner for their own) | `/finance` | Pick the day, **Run settlement**. | Statement per operator: gross, 5% platform fee, net, mock payout reference; CSV download. |
| 17 | Passenger | passenger1 | `/app/passenger` | Sign in (password or phone code). Look at **Tickets**, try **SOS**. | Ticket for the trip near Okene; SOS raises a passenger panic for that trip. |
| 18 | Self-reported travel | passenger2 | `/my-travels` | Look at the saved travel; add another. | Marked self-reported until a park or operator confirms it. |
| 19 | Printing / USSD (stubs) | clerk | ticket page → **Print** | `/ticket/<id>/print` prints a 58 mm ticket from the browser. USSD (`/api/ussd`) only answers when `USSD_ENABLED=true`. | — |

## After testing

- **Admin → Staff accounts → Disable all demo accounts** switches every demo login off (they can be re-enabled by running the seed again).
- Remove `DEMO_ACCOUNT_PASSWORD` from Coolify if you do not want it kept in the environment.
- Demo data follows the same 90-day retention as everything else.
