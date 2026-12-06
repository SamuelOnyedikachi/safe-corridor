---
title: Control room
area: Operations
order: 30
access: staff
pages: /control, /control/search, /control/reports, /control/convoys
summary: Alerts, trips, filters, markers and the field reports inbox.
---

## Alerts and trips {#alerts}
The left panel has two tabs. **Alerts** lists open incidents with a countdown to the acknowledgement deadline; **Acknowledge** takes ownership. **Trips** lists trips on the road with last position and time since the last signal. Click a trip to select it on the map, message the driver or open its incident. The count cards (On road, Boarding, Open alerts, Signal stale, Advisories) open the matching items; click the card again to clear it. **Zone activity** under the search box lists geofence alarms, notifications, driver zone warnings and automatic departures from the last 6 hours.

## Map dock {#dock}
The centre dock holds **Map** (style), **Filters**, **Widgets** and **Markers**. **Markers** switches between symbols (dots and arrows) and realistic vehicle and building icons. The choice is saved on your account.


## Replay {#replay}
**Replay** in the dock turns the control room map into a time machine: pick a time, play it back at up to 600x, pause and query. The count cards and the selected-trip panel hide while you replay; the left panel stays live so a new alert is never missed. **Back to live** returns. Details are in [Live map replay](/docs/live-map#replay).
## Reading a vehicle {#vehicles}
Hovering a vehicle shows a small chevron for its heading. The detail card shows speed, off-route distance and last fix. Off-route is measured against the route's buffer (set on the route).

## Ask in plain words {#search}
**Ask in plain words** searches the incidents you are allowed to see. The AI only turns your words into filters (type, severity, place, period); check the filters it shows before relying on the results.

## Field reports {#field-reports}
Reports from the driver and passenger apps land in the inbox. Nothing there raises an alert until you log it. When report triage is on, the AI suggests a trigger and severity; you decide whether to log it.

## Sample data and simulation {#simulation}
Operators that look obviously simulated are marked "Simulated". The super admin controls the simulation under [Platform settings](/docs/admin-settings#simulation).

## Convoys {#convoys}
Government groups plan and run their own convoys under **Convoys**. Each convoy vehicle is tracked as a trip, so alarms, geofences and zone history work as usual. Convoys never show on the public map, and convoy codes cannot be looked up by the public.
