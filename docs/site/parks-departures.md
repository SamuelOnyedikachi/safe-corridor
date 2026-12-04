---
title: Parks and departures
area: Operations
order: 60
access: staff
pages: /park, /departures, /admin/parks, /admin/schedules, /app/park
summary: Opening a departure, boarding, departing, schedules and arrivals.
---

## Starting a departure {#new-departure}
On **Park**, choose the route, vehicle and (optionally) the driver, then **Open boarding**. The departure time is Lagos time. A fare override applies to this trip only; leave it blank to use the route fare. Only active, compliant vehicles are listed.

## Boarding {#boarding}
Add each passenger with name, phone, next of kin and the verification the settings require. Phones are stored encrypted. Read the privacy notice to the passenger and tick the box before adding them. Seats are limited to the vehicle's capacity.

## Departing and arriving {#depart}
**Depart** closes the manifest and starts tracking. It is blocked when a required verification step is missing or when the vehicle, insurance, roadworthiness or driver's licence is expired and the operator has compliance blocking on. **Arrived** closes the trip. When the vehicle drives out of the park while the trip is still boarding, the trip departs automatically once the same checks pass (see [Geofences](/docs/geofences#auto-depart)).

## Departures board {#board}
**Departures** lists today's trips by park with status and delays. **Board view** is a large, auto-refreshing display for a park wall. A delay shows the new time next to the struck-out scheduled time.

## Schedules {#schedules}
Schedules create recurring trips. Trips for today and tomorrow are created automatically and appear on the departures board. Times are West Africa Time; a departure that has already left today starts tomorrow. Pausing a schedule removes upcoming trips without passengers.

## Motor parks {#motor-parks}
The shared national list of parks is maintained by the platform; operators add their own. Long stops inside a park's radius never raise an alarm.

## Arrivals {#arrivals}
The destination park manager scans each passenger's ticket as they leave the vehicle. Passengers not scanned out after arrival raise a missing-passenger alert.
