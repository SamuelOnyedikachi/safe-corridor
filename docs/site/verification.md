---
title: Verification
area: Privacy
order: 55
access: staff
pages: /park, /console, /admin/settings
summary: NIN, phone and photo-ID checks, and the minimum level.
---

## Steps {#steps}
Each step (phone code, NIN, photo ID, next of kin) can be **off**, **optional** (available to clerks) or **required** (blocks the passenger being added or the trip departing). The default is that nothing is required. Operators can set a higher minimum level on their organisation page, never a lower one.

## NIN {#nin}
NIN is optional for passengers and drivers. A missing NIN never blocks boarding or departure unless you set "NIN typed on the form" or the NIN check to required. NINs are stored encrypted (AES-GCM) with an HMAC for lookups, shown masked, and every view is audited. Without a NIN provider (`NIN_PROVIDER=none`), checks return unavailable and never block boarding; "required" is refused until a provider is set.

## Levels {#levels}
Level L0 means no checks; each completed check raises a passenger's level. The trip's minimum level and required checks are shown on the boarding screen.
