# Assistant knowledge (hand-written guide)

This file feeds the staff assistant's site map together with what `scripts/build-knowledge.ts` reads from the pages.
Each `## ` block is one answer. `link:` is the in-app page and section (`#anchor` = a Panel title slug, an explicit
`id`, or `#field-<input name>`). The assistant only offers a block to people whose account can open that page.
Run `npm run ai:knowledge` after editing.

## Driver details
link: /console#drivers
who: Operator admins (and the super admin)
keywords: driver, drivers, licence, license, next of kin, blood group, driver phone, pin, duress, add driver, edit driver
Add drivers and edit their details (phone, licence number and expiry, blood group, NIN, next of kin) in the Drivers section of Fleet & routes.
1. Open Fleet & routes.
2. Scroll to Drivers.
3. Edit a driver's row, or use the form at the bottom to add one, then press Save.
4. Use Reset PINs if the driver forgot the cancel or duress PIN.

## Driver licence expiry
link: /console#field-licenseExpires
who: Operator admins
keywords: licence expiry, license expiry, expired licence
Each driver row in Fleet & routes has a licence expiry date. The dashboard's compliance flags list expiring licences.
1. Open Fleet & routes, Drivers.
2. Set the licence expiry date and press Save.

## Vehicles and trackers
link: /console#vehicles-and-trackers
who: Operator admins
keywords: vehicle, bus, plate, tracker, imei, insurance, roadworthiness, seats, add vehicle
Add a vehicle, link a GPS tracker (IMEI) and record insurance and roadworthiness expiry.
1. Open Fleet & routes, Vehicles and trackers.
2. Fill plate, model, seats and the tracker IMEI, then press Add vehicle.

## Routes
link: /console#routes
who: Operator admins
keywords: route, add route, fare, expected minutes, road geometry
Create a route between two parks with its fare and expected journey time.

## Start a departure (manifest)
link: /park#new-departure
who: Park clerks and operator admins
keywords: new trip, departure, manifest, board passengers, sell ticket, create trip
Create a departure for today, then add passengers on its boarding page.
1. Open Park.
2. Choose the route, vehicle and driver, set the time and press Create.
3. Open the trip in "Departures, last 2 days" to add passengers and close the manifest.

## Delayed or cancelled departures
link: /departures#departures-board
who: Park clerks, control operators, operator admins and the central room
keywords: delay, delayed, late, cancel, departures board, tv board
The departures board shows every upcoming trip; mark one delayed (with a new time) or cancelled from its row.

## Live trips and alarms
link: /control#live-trips
who: Control operators, central room, agency officers (granted incidents only)
keywords: sos, panic, alarm, live trips, acknowledge, incident, control room
Live trips and open alarms. Acknowledge an alarm, then confirm or close it from the incident page.

## Incident search
link: /control/search
who: Control room staff
keywords: search incidents, find incidents, breakdowns, past incidents
Ask in plain words (e.g. "panic alerts near Lokoja last week"); results respect what your account may see.

## Motor parks list
link: /admin/parks#add-a-park
who: Super admin, central room and operator admins
keywords: motor park, add park, park location, lga, state, park import
The shared national list of motor parks. Add one with its state and LGA, or import a CSV.

## Organisations
link: /admin/orgs#new-organisation
who: Super admin (operator admins see their own organisation)
keywords: operator, company, organisation, agency, add operator, cac, frsc permit
Create transport operators, parks and agencies, and edit their details and alarm rules.

## Staff accounts
link: /admin/staff#new-staff-account
who: Super admin and operator admins (for their own organisation)
keywords: staff, invite, user account, role, control operator, park clerk, add user
Create staff accounts and give them roles. Drivers are added on Fleet & routes instead.

## Risk zones and advisories
link: /admin/corridors
who: Super admin, corridor admins and the central room
keywords: risk zone, corridor, advisory, night only, hotspot
Draw risk zones on the map and publish advisories for the public map.

## Schedules
link: /admin/schedules#new-schedule
who: Operator admins and park clerks
keywords: schedule, timetable, recurring departure, daily trip
Recurring departures; the worker turns them into trips for today and tomorrow.

## Settlement and payouts
link: /finance#settlement
who: Finance staff, operator admins (their own organisation) and the super admin
keywords: settlement, payout, cash, revenue, fee, statement
Daily statements per operator, settlement status and unusual days.

## Public map draw tools
link: /admin/settings#live-draw-roles
who: Super admin
keywords: draw tools, live map tools, circle, polygon, measure, public map
Choose which roles may use the drawing tools on the live map. Off for everyone by default; signed-out visitors never get them.

## Platform settings
link: /admin/settings
who: Super admin
keywords: settings, sms, retention, escalation, proximity, manifest read
Platform-wide settings: alarm escalation, SMS, data retention, passenger verification and more.

## AI settings
link: /admin/ai#features
who: Super admin
keywords: ai, turn off ai, assistant settings, model, provider
Switch AI features on or off and see the AI call audit (metadata only).

## Audit log
link: /admin/audit
who: Super admin
keywords: audit, who changed, history, log
Every sensitive action, searchable in plain words.

## Passenger directory
link: /passengers#search
who: Operator staff, the central room, agency officers and park managers (masked as on the page)
keywords: passenger, traveller, find passenger, passenger history
Search passengers by name or phone. Details are masked; full manifests open only within incident scope.

## Change your password
link: /account#change-password
who: Everyone signed in
keywords: password, change password, reset my password
Change your own password on My account.

## Two-step sign-in
link: /account#two-step-sign-in
who: Everyone signed in
keywords: 2fa, two step, authenticator, otp
Turn on two-step sign-in with an authenticator app.

## Sign out
link: /account#sign-out
who: Everyone signed in
keywords: sign out, log out, logout
Sign out is on My account (click your name at the top right).

## Messages
link: /
who: Staff with message access and drivers
keywords: message, messages, chat, send message, voice note, attachment
Open Messages from the speech-bubble icon in the top bar to read and start conversations, attach files or record a voice note.

## Reports and analytics
link: /reports#trips-per-day
who: Super admin, central room and operator admins
keywords: report, analytics, chart, trips per day, hotspots
Charts of trips, incidents by trigger, hotspots and flagged items.

## Theme and map style
link: /account#appearance
who: Everyone signed in
keywords: dark mode, light mode, theme, night, day, map style, markers, realistic markers
The map style sets the site theme: Night is dark, Day and OSM are light. Change it from the Map button on any map, or under Appearance on My account. Your choice is remembered on this device and your account.
