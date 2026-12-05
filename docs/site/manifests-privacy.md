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
The operator and park on the trip, the assigned driver, and FRSC (after departure) can open every trip manifest. CisTech and other agencies can open one during an active incident, with an incident grant, or after an approved request. Anyone else who tries is shown a refusal, and the attempt is logged. At departure the sealed manifest is sent in-app to the driver, the operator and FRSC.

## Masking {#masking}
Names, phones, NIN and next of kin are shown with asterisks on a manifest. Each field has its own show/hide control; revealing one field does not reveal the others, and each reveal is fetched and audited on the server. The sealed PDF stays masked. A phone is stored encrypted. There is no public passenger list. Searches and profile views are written to the audit log.

**Self-reported travels** are journeys passengers add themselves. They appear in the passenger directory for review. Confirm one only if the park or operator recognises the journey. Searches and profile views in the directory are written to the audit log, and names, phones, NIN and next of kin are masked in the list.

## CisTech manifest read {#cistech-read}
The platform support partner (CisTech) can open a manifest only **during an incident** by default: while an incident on that trip is open, acknowledged or confirmed. The super admin can switch the mode to **always**, with a reason that goes in the audit log. Operators always see their own manifests; agencies only during a handed-off incident. Every view is audited either way.

## Audit {#audit}
Every sign-in, admin change, export and manifest view is written to the audit log with who, when and why. Times are in WAT. Viewing a manifest records the incident that justified it.

## Consent and retention {#retention}
Passengers are told, and clerks read out, that their details are used for safety on this trip, shared only in an emergency, and deleted after 90 days unless an incident needs them. Records tied to an incident under legal hold are kept regardless. A departed trip that has not arrived raises an overdue alarm once it passes the configured percentage of the route's expected time (default 150%).

## Exports {#exports}
Report exports contain no passenger names, phone numbers or coordinates. The revenue CSV has trip totals and payment-method counts only. Every export is audited.

## Data protection {#ndpa}
Personal data is processed under the Nigeria Data Protection Act 2023. See [Privacy](/docs/privacy).
