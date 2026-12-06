---
title: Platform settings
area: Administration
order: 80
access: staff
pages: /admin/settings, /admin/orgs, /admin/staff, /admin/devices, /admin/import, /admin/audit
summary: Super-admin settings, simulation, staff, imports and the audit log.
---

## How settings work {#how}
Saved values override the server environment. Leave a box blank to go back to the default. Blank or invalid values never switch a safety rule off.

## Simulation {#simulation}
The Simulation switch adds simulated operators, vehicles and moving trips to the live map and the control room, so there is activity to show before real data exists. **Off** removes only simulated rows, never real operators, trips or incidents. It needs a confirmation because it changes what everyone sees. The walkthrough sample accounts are separate and are managed under Staff accounts.

## Live-map drawing roles {#live-draw-roles}
Choose which roles get the vertical drawing toolbar on the live map. It is off for everyone by default. The super admin always has it; signed-out visitors never do.

## Alarm timers {#ack-timers}
The platform default acknowledgement timer and the escalation ladder. Operators can set their own timer on their organisation page. After step 2, reminders repeat until someone acknowledges.

## Map attribution {#map-attribution}
The credit line at the bottom right of every map. By default it reads **CisTech Map** (linking to maps.collab.name.ng) followed by the OpenFreeMap, OpenMapTiles and OpenStreetMap credits. You can edit it as HTML: links (`a` with an http, https or mailto `href`, `title`, and `target` of `_blank` or `_self`), `b`, `strong`, `i`, `em`, `span` (with `title`), `small` and line breaks are kept; scripts, styles, images, event handlers and any other tag or attribute are removed. Links that open a new tab get `rel="noopener noreferrer"`. Leave it blank or press **Reset to default** to go back to the default. Maps pick up a change on the next page load. Keep the OpenStreetMap credit: the map data licence requires it.

## Proximity alerts {#proximity}
Switches and limits for alerts to nearby drivers; see [Incidents](/docs/incidents#proximity-alerts).

## SMS {#sms}
Sender IDs must be registered with the NCC through your SMS provider. Without SMS, alerts show in-app only.

## Retention {#retention}
How long passenger records are kept (default 90 days) and the overdue-trip percentage. Records tied to an incident under legal hold are kept regardless.

## Organisations and staff {#staff}
Create organisations (operators, parks, fleets, agencies) and staff accounts with a temporary password that must be changed at first sign-in. Suspending an account signs the person out at once; a new temporary password signs them out everywhere. The super admin account itself is managed from the server environment. Someone who works for several organisations can only be changed by the super admin.

## Sample accounts {#sample-accounts}
The `*.sc@collab.name.ng` walkthrough accounts can be disabled or enabled together. Your own account is never touched.

## Importing data {#import}
Upload a CSV or Excel file, preview the rows, then commit. Imports are upserted by a natural key and written to the audit log. Never put passwords in an import file.

**Rules per file type** (also in each downloadable template):

- **Motor parks**: Platform-wide if you are a platform admin and leave operator blank. Natural key: name + state (platform) or name within an operator. Zone is filled from the state when blank.
- **Operators**: Natural key: name (or slug). Super admin only. Do not invent phone or email if the source left them blank.
- **Staff accounts**: Do not include a password column. Accounts are created with a one-time temporary password, shown once after commit. Natural key: username or phone.
- **Vehicles**: Natural key: operator + plate. Status: active, maintenance, decommissioned. Leave chassis and tracker blank if unknown.
- **Drivers**: Natural key: operator + full name, or phone if present. Temporary passwords are issued on create (shown once). Do not put passwords or PINs in the file.
- **Routes**: Fare is in naira (e.g. 45000) and is stored as kobo. Natural key: operator + origin park + destination park. If operator is omitted during a platform seed, the route is created for every operator.
- **Route stops**: Natural key: operator + origin + destination + sequence (or park). Fare from origin is in naira. Leave distance, fare and time blank if unknown.
- **Passengers (manifest)**: Adds passengers to an open trip (boarding or scheduled, manifest not closed) of your operator. NIN is optional (11 digits). consent must be yes: the passenger agreed to the privacy notice. Natural key: trip + seat; existing seats are skipped, never overwritten. No passwords or PINs.
- **Schedules**: Days are ISO weekdays 1=Mon … 7=Sun, e.g. 12345 for Mon–Fri. Natural key: operator + route + plate + departTime + days + validFrom.

## Audit log {#audit}
Every sign-in, admin change, export and manifest view, with times in WAT. **Ask in plain words** turns a sentence into filters (actions, person, period); check the filters it used.

## Private trips and ambulances {#private-ambulance}
**Private interstate trips** lets travellers in their own car register the car, companions and next of kin and be followed from their phone; a trip already under way keeps SOS when switched off. **Ambulance self-onboarding** opens /ambulance/join; applications wait for super admin verification. Also set here: how long after ETA (and with no signal) a private trip counts as overdue, the ambulance search radius, the highway distance used by the hospital import, and the radius for nearest hospitals on an incident.

## Signed-in devices {#devices}
Super admins can open **Admin → Signed-in devices** to see which accounts are signed in together on each browser, filter by person or organisation, and sign one account or a whole device out. Each revocation is written to the audit log. Staff manage their own device list under [Account and security](/docs/account-security#switch-accounts).
