---
title: Fleet and drivers
area: Operations
order: 65
access: staff
pages: /console, /admin/orgs
summary: Routes, vehicles, drivers, PINs and compliance.
---

## Routes {#routes}
Road geometry is stored on the route; deviation and replay run on it. The buffer (metres) is how far a vehicle may stray before it counts as off-route. Retiring a route keeps history; retired items cannot be picked for new trips.

## Vehicles and trackers {#vehicles}
Vehicles have plate, seats and optional tracker. **Read expiry from document** reads insurance or roadworthiness dates from a photo (AI), which you check before saving.

## Drivers {#drivers}
Drivers sign in to the driver app. Edit their details (phone, licence number and expiry, blood group, NIN, next of kin) in the Drivers section. **Reset PINs** if the driver forgot them.

## Cancel and duress PINs {#pins}
The cancel PIN cancels a panic. The duress PIN looks the same to anyone watching but silently raises an alarm. Never share them by SMS or chat.

## Compliance blocking {#compliance}
When on, departures and scheduled-trip creation are blocked while insurance, roadworthiness or the driver's licence has expired.

## Organisation settings {#org-settings}
Each operator can set its alarm timers, minimum verification level (never lower than the platform minimum), compliance blocking and agency coverage. Suspending an organisation removes its staff's access; trips and records are kept.

Operators set their own alarm rules on the organisation page: the acknowledge timer (the platform default applies if unset), the long-stop alarm, the silence alarm, the off-route buffer and the minimum passenger verification level (never lower than the platform minimum). Changes apply to the next alarm. Long stops inside a motor park's radius never raise an alarm; the national park list is under Fleet → Motor parks.
