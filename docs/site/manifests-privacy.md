---
title: Manifests and privacy
area: Privacy
order: 50
access: staff
pages: /console, /park, /control, /passengers, /admin/settings, /app/agency, /reports
summary: Who can see passenger details, masking, audit, retention and consent.
---

## Manifests {#manifests}
Every seat is on a manifest with a name, phone, next of kin and, depending on the settings, a NIN. The manifest is closed at departure and sealed with a SHA-256 fingerprint so later edits are visible.

## Who can see what {#access}
The operator and park on the trip and the assigned driver can open its manifest. FRSC can open every public and private trip's manifest, with or without an incident; government convoys are not included. The super admin can open every manifest, convoys included. Both find them under **Manifests** (FRSC in the agency app, super admin under Safety), with search, filters and an FRSC corridor badge. Names, phones and next of kin stay masked until you tap **Show**, and every view and reveal is logged. CisTech and other agencies can open one during an active incident, with an incident grant, or after an approved request. Anyone else who tries is shown a refusal, and the attempt is logged. At departure the sealed manifest is sent in-app to the driver, the operator and FRSC.

## Masking {#masking}
Names, phones, NIN and next of kin are shown with asterisks on a manifest. Each field has its own show/hide control; revealing one field does not reveal the others, and each reveal is fetched and audited on the server. The sealed PDF stays masked. A phone is stored encrypted. There is no public passenger list. Searches and profile views are written to the audit log.

**Self-reported travels** are journeys passengers add themselves. They appear in the passenger directory for review. Confirm one only if the park or operator recognises the journey. Searches and profile views in the directory are written to the audit log, and names, phones, NIN and next of kin are masked in the list.

## CisTech manifest read {#cistech-read}
The platform support partner (CisTech) can open a manifest only **during an incident** by default: while an incident on that trip is open, acknowledged or confirmed. The super admin can switch the mode to **always**, with a reason that goes in the audit log. Operators always see their own manifests; agencies only during a handed-off incident. Every view is audited either way.

## Audit {#audit}
Every sign-in, admin change, export and manifest view is written to the audit log with who, when and why. Times are in WAT. Viewing a manifest records the incident that justified it.

## Consent and retention {#retention}
Passengers are told, and clerks read out, that their details are used for safety on this trip, shared with FRSC for road safety, and deleted after 90 days unless an incident needs them. Records tied to an incident under legal hold are kept regardless. A departed trip that has not arrived raises an overdue alarm once it passes the configured percentage of the route's expected time (default 150%).

## Exports {#exports}
Report exports contain no passenger names, phone numbers or coordinates. The revenue CSV has trip totals and payment-method counts only. Every export is audited.

## Data protection {#ndpa}
Personal data is processed under the Nigeria Data Protection Act 2023. See [Privacy](/docs/privacy).

## Shared with FRSC {#frsc}
Booking, park check-in, walk-on join and starting a private trip all say: "Your trip details are shared with FRSC for road safety." Government convoys are the only trips FRSC does not see.

## Joining a trip from your phone {#join}
If your phone number is on a trip's manifest and you have an account, the passenger app shows "You're on SC-xxxx, A to B. Join trip?". **Join** works only within about 150 m of the bus or its park. The join stays **Pending** until your phone has moved with the bus for about 2 km, then shows **On board**. It is dropped if that doesn't happen within about 20 minutes of departure, or if you split off. Pending joins never appear on maps, counts or alerts. If you never tap but travel with the bus, the trip is linked as unconfirmed and you can confirm or leave with one tap. The agent's check-in still decides who boarded.

Private travellers can show companions a QR code and a 4-digit PIN (it changes every 10 minutes) in **My car**. Companions must be at the car with location on.
