---
title: Finance and settlements
area: Finance
order: 70
access: staff
pages: /finance, /reports
summary: Fees, daily settlement, statements and unusual-day flags.
---

## Fees and providers {#fees}
A platform fee applies to each fare. Online payments go through the configured provider (Paystack, Monnify or the mock provider for testing). Missing provider settings are listed at the top of the Finance page.

## Settlement {#settlement}
Settlement runs automatically after 02:00 WAT for the previous day. Online fares minus all fees are paid out. In mock mode the payout is simulated; for Paystack and Monnify the payout is marked for manual transfer. Run it by hand from the Settlement card if needed; it is audited.

## Statements {#statements}
Daily statements appear after the first settlement run and export to CSV from the page. Operators see their own organisation only.

## Unusual days {#unusual-days}
The AI compares each origin park with its own previous 28 days (last 7 days shown) using aggregates only. A flag is a prompt to check the park's cash book, not a finding.

## Reports {#reports}
Reports cover trips, alarms, revenue by payment method and compliance. Exports contain no passenger names, phone numbers or coordinates.
