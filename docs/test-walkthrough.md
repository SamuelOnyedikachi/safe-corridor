# Test walkthrough: boarding → incident → agencies → resolution → arrival → settlement

This script uses the demo accounts created by `npm run db:seed:demo`. **Every account uses the password you set in
`DEMO_ACCOUNT_PASSWORD`.** No password is written in this repo. Sign in with the email (or the username, which is the part
before `@`). Demo accounts never have to change their password, and the super admin can switch them all off in one click
(**Admin → Staff accounts → Disable all sample accounts**).

There is no email OTP anywhere in the app. Sign-in is a password (staff, optional two-step authenticator code), and passengers
can also sign in with a phone SMS code. If `REQUIRE_2FA=true`, staff demo accounts (admins and control rooms) will be asked to
set up an authenticator app at first sign-in.

## Set up (once)

1. In Coolify, open the resource → **Environment Variables**, add `DEMO_ACCOUNT_PASSWORD` (at least 10 characters).
   Optionally add `DEMO_CANCEL_PIN` and `DEMO_DURESS_PIN` (4–6 digits, different) for the demo drivers; otherwise the seed prints
   random PINs once. Save and **redeploy** so the containers get the variable.
2. Open the **web** container → **Terminal** and run `npm run db:seed:demo`. It prints the walkthrough trip code
   (an ordinary `SC-XXXXX` code, boarding at Garrison Motor Park, Port Harcourt) and the two trips already on the road near Okene. Run it again at any time
   to reset the password, re-enable the accounts or create a fresh boarding trip after the previous one departed.
3. Keep `PAYMENT_PROVIDER=mock` for the walkthrough (payments complete on a local test page; no money moves).

## Sample accounts

| Email | Role | Use it for |
|---|---|---|
| `superadmin.sc@collab.name.ng` | Super admin (platform), Adaeze Okonkwo | Platform settings, CisTech read mode, verification steps, staff, Simulation switch (Platform settings), live-map drawing roles |
| `central.sc@collab.name.ng` | Central 24/7 room, Ibrahim Musa | Control room for all operators; Onitsha Express Shuttle's alarms |
| `corridor.sc@collab.name.ng` | Corridor admin, Funmilayo Adeyemi | Risk corridors and advisories |
| `finance.sc@collab.name.ng` | Finance, Chukwuemeka Eze | Fee ledger, daily settlement, statements CSV |
| `owner.sc@collab.name.ng` | Operator admin, Garden City Motors (Ngozi Okafor) | Operator rules, fleet, routes, own statements |
| `control.sc@collab.name.ng` | Control operator, Garden City Motors (Tunde Bakare) | Operator control room, incidents |
| `clerk.sc@collab.name.ng` | Park clerk / boarding agent, Garrison Motor Park (Blessing Amadi) | Boarding, ticket scan, departure (web `/park` or app `/app/agent`) |
| `parkmgr.sc@collab.name.ng` | Destination park manager, Utako Motor Park (Aisha Bello) | Arrivals and scan-out (`/app/park`) |
| `driver1.sc@collab.name.ng` | Driver Emeka Nwosu, walkthrough trip (RSH-482-XA) | Driver app `/app/driver` |
| `driver2.sc@collab.name.ng` | Driver Yakubu Danjuma, on the road near Okene (RSH-517-XA) | Presses panic |
| `driver3.sc@collab.name.ng` | Driver Chinedu Obi, Onitsha Express Shuttle, ~2.5 km behind (AWK-233-KD) | Receives the proximity alert |
| `nscdc.sc@collab.name.ng` | Agency officer, NSCDC FCT Command (Halima Yusuf) | Agency app `/app/agency` |
| `police.sc@collab.name.ng` | Agency officer, Nigeria Police, FCT Command (Segun Ogunleye) | Agency app, dispatch and comms |
| `frsc.sc@collab.name.ng` | Agency officer, FRSC Sector Command, Lokoja (Kelechi Uzor) | Crash alerts |
| `nema.sc@collab.name.ng` | Agency officer, NEMA North Central Zonal Office (Zainab Abdullahi) | Crash alerts |
| `govadmin.sc@collab.name.ng` | Convoy admin, Government trips (Bukola Adewale) | Convoys `/control/convoys`, official cars and drivers |
| `govdesk.sc@collab.name.ng` | Convoy desk, Government trips (Abdullahi Sani) | Convoy control room; Abuja → Lokoja and critical-corridor convoys |
| `govdriver1.sc@collab.name.ng` | Government driver Peter Okoro (FG-482-A11), convoy to Lokoja | Driver app `/app/driver` |
| `govdriver2.sc@collab.name.ng` | Government driver Musa Ibrahim (FG-483-A11), second car to Lokoja | Driver app |
| `govdriver3.sc@collab.name.ng` | Government driver Chidi Anyanwu (FG-528-A11), convoy on Abuja – Kaduna – Kano | Driver app; FRSC critical corridor 6 |
| `govdriver4.sc@collab.name.ng` | Government driver Yusuf Abubakar (FG-529-A11), second car on Abuja – Kano | Driver app |
| `frscliaison.sc@collab.name.ng` | FRSC liaison officer, FRSC Sector Command, Lokoja (Aminu Danladi) | Agency app: critical-corridor alarms, **Manifests** feed (convoys excluded) |
| `passenger1.sc@collab.name.ng` | Passenger Amaka Nnadi (phone 0803 000 9101), riding the trip near Okene | Passenger app `/app/passenger`: ticket, SOS |
| `passenger2.sc@collab.name.ng` | Passenger Oluwaseun Afolabi (phone 0803 000 9102), has a self-reported travel | `/my-travels`, passenger app |
| `traveller.sc@collab.name.ng` | Private traveller Chiamaka Obi (phone 0803 000 9401), own car LSD-284-KT, travelling Lagos → Abuja with two companions | Passenger app → **My car**: live track, I'm OK, SOS, share link, trip history |
| `ambulance.sc@collab.name.ng` | Ambulance crew, Confluence Rapid Response Ambulance, Lokoja (Usman Abdullahi) | Ambulance app `/app/ambulance`: dispatches, status, live location |

All organisations, parks, vehicles, trips and people created by the seed are fictional. They use ordinary Nigerian names so
the product does not look like a demo, but they stay separate from real data: they live in their own organisations (slug
prefix `sc-demo-`, flagged `is_demo`, shown with a small "sample" badge in Admin), and the walkthrough parks are
"Garrison Motor Park, Port Harcourt" and "Utako Motor Park, Abuja".

Re-running `npm run db:seed:demo` is safe: rows are matched by stable keys (usernames, organisation slugs and a `seed_key`
on parks, routes, vehicles and trips), never by display name. Rows made by older versions of the seed ("Demo Driver One",
"Garrison Park (demo)", `DEMO-101-SC`, `SC-DEMO-1234`) are adopted inside the sample organisations and renamed in place;
nothing outside those organisations is touched.

The **Simulation** switch (super admin only: **Admin → Platform settings → Simulation**; it used to be a "Demo on" button on the live map)
has explicit **On** and **Off** buttons, a status line (operators, vehicles and trips on the road) and a confirmation step. On adds a
separate set of moving operators, simulated risk zones and advisories (landmarks now come from the OpenStreetMap import, not the simulation) (marked "Simulated"); Off removes them again. The sample
accounts above are not part of it and are never removed by it. The change shows on the live map and in the control room within seconds.

The role apps are installable PWAs and are not linked from the homepage: open the link on a phone and use **Add to home screen**.

| App | Link |
|---|---|
| Driver | `https://sc.collab.name.ng/app/driver` |
| Boarding agent | `https://sc.collab.name.ng/app/agent` |
| Passenger | `https://sc.collab.name.ng/app/passenger` |
| Agency | `https://sc.collab.name.ng/app/agency` |
| Destination park | `https://sc.collab.name.ng/app/park` |
| Ambulance | `https://sc.collab.name.ng/app/ambulance` |

Tip: use separate browsers or private windows for each account, so several people can be signed in at once.

## Step by step

| # | Stage | Account | Where | What to do | What you should see |
|---|---|---|---|---|---|
| 1 | Settings | superadmin | `/admin/settings` | Look at **CisTech manifest read** (default *incident only*) and **Verification steps** (each off / optional / required, minimum level). Leave the defaults or change one with a reason. | A notice explains the current read mode; changes are audited. |
| 2 | Walk-in boarding | clerk | `/park` → the walkthrough trip (code printed by the seed) | Add a passenger with NIN, tick "photo ID seen" and pick the ID type; add a second passenger **without** NIN; press **NOK confirmed** on one. | Both are added (a missing NIN never blocks). NIN shows masked. The checks done appear as green pills per passenger. |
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

## Private trips, hospitals and ambulances

1. Sign in as `traveller.sc` and open `/app/passenger` → **My car**: the active Lagos → Abuja trip with its live track, companions and history.
   Tap **I'm OK**, then **Share** to get a family link and open it in a private window (first name, towns and ETA only).
2. Sign in as `central.sc`: the trip shows in the control room with a **Private** pill; the public live map shows it as "Private car".
3. As `superadmin.sc`, open **Admin → Landmark review**, approve a few hospitals near Lokoja (or "approve all pending hospitals").
4. As `control.sc` or `central.sc`, open the panic incident near Okene: **Nearest help** lists police, hospitals, health centres, fuel,
   motor parks, government offices and more with icons; **Ambulance** lists Confluence Rapid Response Ambulance. Dispatch it.
5. Sign in as `ambulance.sc` on `/app/ambulance`: accept the job, step it to On the way and On scene, and share location.
6. Open `/ambulance/join` in a private window and submit an application; it appears in **Admin → Ambulance providers** for the super admin.
7. On the live map, open **Measure / Mark an area**, type "Abia North" or pick a district from the senatorial list: the outline and area appear.

## AI steps (optional)

These need `AI_PROVIDER=replicate` with `REPLICATE_API_TOKEN` (real models), or `AI_PROVIDER=mock` (canned answers that match the demo data). Run `npm run db:seed:demo` and then `npm run ai:backfill` first. The sample photos are fictional and live in `public/demo/ai/`; open them from `https://<your-domain>/demo/ai/ticket-sample.jpg`, `…/id-sample.jpg` and `…/insurance-sample.jpg`, save them to the phone or PC, and pick them when the camera opens. Every suggestion carries an "AI suggested, check before saving" label; nothing is saved until you press the normal button. Details in `docs/ai.md`.

| # | Feature | Account | Where | What to do | What you should see |
|---|---|---|---|---|---|
| A1 | Settings and audit | superadmin | `/admin/ai` | Look at the provider box, the feature switches and **Keep ID photos** (off). | Models listed; after the steps below, every call appears in **AI call audit** (feature, model, time, cost; no text or images). |
| A2 | Ticket snap (passenger) | passenger2 (phone sign-in) | `/my-travels` (or passenger app → **Snap a paper ticket**) | **Snap ticket** → pick `ticket-sample.jpg`. | Name, park, operator, plate, date, seat and notes filled and highlighted; "Looks like trip SC-DEMO-xxxx …" (driver2's trip on the road). Check and press **Add travel**; `/passengers` shows "ticket read by AI" with the trip match. |
| A3 | ID + ticket snap (clerk) | clerk | `/park` → walkthrough trip → Add passenger | **Snap ID** → `id-sample.jpg`, then **Snap ticket** → `ticket-sample.jpg`. | Name and NIN from the ID; seat, fare and receipt from the ticket. The name from the ID is kept. "I saw the photo ID" stays for you to tick. |
| A4 | Document expiry | owner | `/console` → vehicle RSH-482-XA → edit | **Read expiry from document** → `insurance-sample.jpg`. | Insurance expiry filled; a note if the plate on the document differs. Press **Save** to keep it. |
| A5 | Duplicates | owner (superadmin sees vehicles and drivers; passengers only during an incident, per CisTech read mode) | `/admin/duplicates` | Look at the vehicle pair (RSH-517-XA / RSH 517 XA) and the passenger pair (same phone, seats 2 and 7) on driver2's trip. | **Merge** the vehicles (keep DEMO-102-SC) or **Not a duplicate**; for passengers only **Mark extra seat no-show** (open manifests) or **Not a duplicate**. Each action is audited. |
| A6 | Driver report | driver1 | `/app/driver` → **Report a problem** | Type (or press **Speak**) "Gunmen don block road after Okene". | "Sent to the control room". |
| A7 | Triage | control | `/control` → **Field reports** | Look at the suggestion, change type or severity if needed, press **Log as incident**. | Incident raised with your choice; timeline shows "AI triage suggestion". |
| A8 | Agency brief | control | `/incidents/<id>` → AI assist | **Draft brief**, edit the text, **Publish to agencies**. | Timeline entry "AI brief"; police/nscdc see the brief on their incident page and `/app/agency`. No names or phones in it. |
| A9 | Plain-words search | control (or superadmin on `/admin/audit`) | `/control` → **Ask in plain words** | "closed security incidents near Okene". | The filters it used as chips, and the matching incidents. |
| A10 | Unusual movement + ETA | central | `/control` → Trips → driver3's trip (tagged "Unusual movement") | Open the trip. | "Unusual movement (advisory)": about 25 km/h where 72 is usual; predicted arrival window. Not an alert. |
| A11 | Hotspots | corridor (or superadmin) | `/admin/corridors/suggestions` | Look at the night cluster near Auchi–Okene; **Approve** or **Dismiss**. | Approve creates a night-only risk corridor (versioned, audited). |
| A12 | Settlement flags | finance | `/finance` → **Unusual days** | Press **Explain (AI)** on yesterday's flag. | Garrison Motor Park cash total far below usual, with a short neutral explanation. A flag is a prompt to check, not a finding. |
| A13 | Passenger assistant | passenger1 | `/app/passenger` → **Help** | Ask "Motor don reach where?", then "Robbers are attacking the bus". | Pidgin answer with the delayed, town-level status of their own trip; for the problem, **Send report** goes to Field reports (A7). |

## After testing

- **Admin → Staff accounts → Disable all sample accounts** switches every seeded login off (they can be re-enabled by running the seed again).
- Remove `DEMO_ACCOUNT_PASSWORD` from Coolify if you do not want it kept in the environment.
- Demo data follows the same 90-day retention as everything else.

## Interface checks (theme, tools, messages, assistant)

| # | What | Who | Where | Do | Expect |
|---|---|---|---|---|---|
| U1 | Theme follows map style | anyone | live map → **Map style** | Pick **Day**, then **Night**, then **OSM**; reload. | Day and OSM switch the whole site to light, Night to dark, with no flash on reload. Signed in, the choice is saved on the account (also under `/account#appearance`). `/park` is dark under Night. |
| U2 | Circle tool | corridor | `/control/corridors` (or the live map when allowed) | Toolbar → **Circle** (key C): press at the centre, drag out the radius, release. | Circle saved with its radius; select it to drag the centre or the edge handle. |
| U3 | Live-map drawing tools | superadmin | `/admin/settings#live-draw-roles` | Tick roles under **Drawing tools on the live map**, save; sign in as one of them. | The vertical toolbar appears on `/` for those roles only. Signed-out visitors never get it. Default: nobody. |
| U4 | Markers | control | `/control` → bottom bar → **Markers** | Switch **Symbols** / **Realistic**. | Vehicles drawn as bus/car icons and parks as buildings; hovering a vehicle shows a thin heading chevron. |
| U5 | Messages | control, driver1 | top bar → message icon | Start a conversation with the driver, attach a photo and a voice note (preview first), send. | Driver sees the unread badge rise without reloading and hears a chime (mute in the panel). Attachments open only for people in the thread. |
| U6 | Assistant | owner, central | footer **AI** badge (or `/control`) | Ask "How many operators are in the north?", "Delayed trips this week", "List open incidents", "Where do I set driver details?" | Counts and tables scoped to what that account can see (owner: own organisation only); the driver-details answer links to `/console#drivers` and the section flashes. Sessions are kept per user; delete or start new from the panel. |
| U7 | State and LGA | owner | `/console` → park or operator form | Type a state, then an LGA. | LGA list limited to the chosen state; unknown values rejected on save and on CSV import. |
