---
title: Geofences
area: Maps
order: 26
access: staff
pages: /admin/geofences, /admin/geofences/[id], /drill/zone_events
summary: Custom zones checked on every GPS fix, driver zone warnings, zone history and automatic park departure.
---

## What a geofence is {#what}
A geofence is a zone you draw. Every GPS fix from a vehicle on a live operator trip is checked against the active zones. Entering, leaving or staying in a zone too long is logged, and depending on the zone type it raises an alarm, notifies the control room or warns the driver. Private trips are checked too, but only against no-go and restricted zones, advisories and risk zones (see [Private trips](#private-trips)).

## Zone types {#types}
- **No-go**: vehicles should never enter. Entering raises a geofence alarm (incident type "Geofence zone alert") and warns the driver.
- **Restricted**: allowed only with care, for example at night. Same as no-go: an alarm and a driver warning.
- **Watch**: an area to keep an eye on. Events only notify the control room (Zone activity); no alarm and no driver warning.
- **Custom**: you choose whether it raises an alarm or only notifies.

Severity (low, medium or high) sets the severity of the alarm it raises.

## Drawing a zone {#create}
Open **Safety → Geofences**. Draw a polygon or a circle with the map tools, or pick a state or senatorial district boundary from the list. Then name the zone, choose its type and alerts:
- **On enter** and **on exit** fire when a vehicle crosses the edge.
- **Dwell** fires once when a vehicle stays inside longer than the minutes you set.
- **Active hours** (WAT, Africa/Lagos) limit when it alerts, for example 22:00 to 05:00 across midnight. Outside those hours events are still logged as "Outside active hours" but do not alert.
- **Applies to** limits the zone to one operator or one route; leave it on all vehicles otherwise.

Operator admins and control operators manage their own operator's zones. Corridor admins, the central room and the super admin manage platform zones, which apply to every operator. Disabling a zone stops it at once and clears who is inside it.

## How a fix is judged {#evaluation}
To avoid false alarms from GPS jitter, a vehicle must be about 25 m inside a zone to count as entering (less for very small zones) and about 60 m outside to count as leaving, and two fixes in a row must agree. The event time is the first of those fixes. Late, replayed or out-of-order fixes are ignored and never alert. If a vehicle's tracker goes quiet for more than 20 minutes, a half-confirmed change starts again; anything older than 6 hours is forgotten. Dwell timers are checked by the worker every few seconds, so a dwell alert fires even if the vehicle stops reporting.

## Driver zone warnings {#driver-warnings}
Live advisories marked as areas or roads, and risk zones (including approved hotspot suggestions), warn the driver when the vehicle enters them. The warning appears on the driver app banner as a "Safe Corridor alert" with **Acknowledge**. If it is not acknowledged within two minutes and the driver has a phone, it is sent by SMS. Each vehicle is warned about a given zone at most once every 2 hours, and a driver gets at most 3 zone warnings in 10 minutes; extra ones are logged as "Not sent (rate limit)". Turn this off under **Admin → Settings → Proximity alerts → Warn drivers entering advisory and risk zones**.

## Private trips {#private-trips}
A traveller on a private trip is warned in the passenger app when their phone enters a no-go or restricted zone, a live advisory area or road, or a risk zone. The warning names the zone and has an **Acknowledge** button. The control room is alerted only when the zone is a no-go zone (an alarm at once) or when a warning is not acknowledged within three minutes. Watch and custom zones are operator tools and do not apply to private trips. Each warning and acknowledgement is kept in the zone history and shown on the private trip's page in the control room. A zone limited to the **Private trips** group applies only to private trips. Turn this off under **Admin → Settings → Proximity alerts → Warn private travellers in no-go, restricted, advisory and risk zones**.

## Groups: Private trips and Government trips {#groups}
**Private trips** and **Government trips** appear wherever you choose an operator: filters, lists, drill-downs, zone scope and reports. Government trips groups plan their own convoys under **Convoys**; each convoy vehicle is tracked as a trip, so alarms, incidents, geofences and zone history work as for any operator. Convoy vehicles are never shown on the public map and convoy codes cannot be looked up by the public.

## Automatic departure {#auto-depart}
When a trip is **boarding** and its vehicle leaves the origin park (about 300 m beyond the park radius, confirmed by three fixes), the trip is departed automatically and marked "auto: left the park". The same checks as the **Depart** button apply: passengers on the manifest, required verification and compliance. If they fail, the trip is not departed; the event is logged as "Left without release" and a geofence alarm tells the control room. A staff departure always wins: whichever happens first departs the trip and the other does nothing. Turn this off under **Admin → Settings → Proximity alerts → Auto-depart when a boarding vehicle leaves its park**.

## Zone history {#history}
Every enter, exit, dwell and park departure is kept in the zone history, with the time (WAT), the vehicle, the trip and what happened (alarm raised, control room notified, driver warned, logged, outside active hours). It appears on each zone's page, on the trip page and in the drill-down list (**Zone events**), 25 per page by default. The vehicles list links each vehicle's zone events. The assistant can count zone events ("how many no-go zone entries this week by operator"); it sees only the zones and vehicles you can see.


## Replay and revisions {#replay}
**Replay** on a zone's page opens the map in replay mode, focused on that zone and its surroundings, at the most recent hour. Use the media bar to play, pause, seek and change speed; drop the zone chip to see the whole map. Every saved change to a zone (shape, radius, type, hours, rules or switching it off) starts a new revision, listed under **Revision history** with the time it was in force. Replay draws the revision that applied at that moment, so an alarm from last week shows against last week's shape. Revisions stay after a zone is deleted and are removed a year after they were replaced. The assistant answers questions like "what happened in zone Okene bypass junction between 9 and 11am on 3 Dec".
## On the map {#map}
Staff see active geofences on the live map as a dashed outline coloured by type (red no-go, amber restricted, blue watch, violet custom) with a hexagon pin. Hover a zone for its type, owner, active hours and how many vehicles are inside now. Turn the layer off with **Geofences** in the map dock. The control room lists recent zone activity (alarms, notifications, warnings and auto departures from the last 6 hours) under the search box.
