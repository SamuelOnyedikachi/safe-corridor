---
title: AI assistance
area: AI assistant
order: 90
access: staff
pages: /admin/ai, /admin/duplicates, /control, /account
summary: What the assistant and AI features do, and the guardrails.
---

## Guardrails {#guardrails}
AI only suggests. People confirm anything that changes a manifest, raises an incident or reaches an agency. Manual forms always work. Personal data is masked before it is sent to a provider, and calls are logged as metadata only (no prompts, images, answers or personal data).

## The staff assistant {#assistant}
The overlay answers where things are and how to do them, deep-links to the exact section, and can answer read-only questions about live data within what your account may see. It never shows pages or numbers outside your role, and says who to ask instead. Chats are saved per user; delete or start a new one at any time.

Counts, rankings, totals, averages and trends are computed over every record you can see, not a page of results. That covers fleet, trips, incidents, money, private trips (central room), landmarks and the review queue (corridor admins and central), ambulance requests (control room scope) and ambulance services (super admin). Private travellers are never counted as an operator.


**Zone activity and replay.** Ask "what happened in zone Okene bypass junction between 9 and 11am on 3 Dec" (or "yesterday", or a date) and the assistant lists the zone events, incidents raised inside and vehicles recorded inside in that window, with a link that opens the replay there. Without a time it uses the replay moment, or the last two hours. While the map is in replay, questions are answered as at the replay moment, and Query area answers use the area as it was then. The same scope applies as on the map.
## Features and switches {#features}
The super admin turns each AI feature on or off. Switches take effect within seconds; all are on by default once a provider is set.

## ID photos {#id-photos}
By default ID photos are used once to extract text and then dropped; they are never logged. The optional "keep ID images" setting stores them encrypted and deletes them after the retention period.

## Embeddings {#embeddings}
Parks, operators, vehicles and routes are embedded for matching. People are never embedded by the provider.

Embeddings cover parks, operators, vehicles and routes; people are never embedded by the provider. To enable AI, set `AI_PROVIDER=replicate` and `REPLICATE_API_TOKEN` in the server environment, redeploy, then run `npm run ai:backfill` (or press *Embed changed rows now*). The call audit stores metadata only: no prompts, images, answers or personal data.

## Duplicates {#duplicates}
Suggestions are computed on this server (names are not sent to the provider). Merging vehicles moves trips, schedules and trackers to the kept vehicle and retires the other; merging drivers suspends the other account; same organisation only. Passengers are never merged because manifests are legal records: link them as the same person, or mark a double entry as a no-show. Merging is audited and cannot be undone automatically.

Suggestions are computed on this server from plates, hashes and name similarity, so names are never sent to the AI provider. Passenger names are shown as initials. Merging moves trips, schedules and trackers to the kept vehicle or driver and retires or suspends the other record (same organisation only). Nothing changes until an admin decides, and every decision is audited.

## Incident briefs {#briefs}
The agency brief is built only from what agencies may see (no names, phones or NIN). It is drafted by AI, checked and published by staff. Severity suggestions change nothing until you press Apply.
