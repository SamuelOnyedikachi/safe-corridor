# Assistant analytics (query_metrics)

The staff assistant answers data questions like an analyst. Counts, rankings, totals, averages, rates and trends are
computed in SQL over every record the person may see, never by the model from a page of rows.

## How a question is answered

1. The model plans up to three read-only tool calls. For any "how many / which … most / total / average / rate / trend /
   by X" question it must use `query_metrics`. A local router (`parseAnalytic` in `src/lib/ai/metrics.ts`) checks the plan:
   if the model picked a list tool, answered from its head, or wrote a query that does not validate, the computed query
   is used instead.
2. `query_metrics` takes a whitelisted spec: `entity`, `measure`, `groupBy`, `period`, `order`, `limit`, `compare`, `top`
   and `filters`. The SQL fragments are fixed in `src/lib/ai/metricsQuery.ts`; filter values are bound parameters.
3. A second model pass writes the answer from the results: the name and the number first, then share, runner-up or
   change, and the scope ("across the operators you can see", "in the last 30 days"). Every number it writes must appear
   in the results; otherwise the computed answer (`composeMetricAnswer`) is shown as is.
4. The overlay shows the answer, a compact table (top 5 with share bars, or a trend chart) and a deep link.

List tools (`list_vehicles`, `list_incidents`, …) still return a page of records and now say "Showing 10 of 130".

## Catalogue

| Entity | Measures | Group by |
| --- | --- | --- |
| vehicles | count, seats, avg_seats | operator, kind, status, model, year, insurance, roadworthiness, state, zone |
| drivers | count | operator, licence, nin, state, zone |
| routes | count, avg_minutes, avg_fare | operator, origin, destination |
| operators | count | type, status, state, zone |
| parks | count | state, zone, lga |
| trips | count, departed, completed, cancelled, delayed, on_time_rate, avg_delay_min, passengers, load_factor | operator, route, origin, destination, vehicle, status, state, zone, day, week, month, hour, weekday |
| incidents | count, open, high_severity, false_alarm_rate, avg_ack_min, avg_close_min | type, severity, status, operator, route, vehicle, state, zone, day, week, month, hour, weekday |
| settlements | gross, online_gross, cash_gross, fees, net_payout, fares | operator, status, day, week, month |

Periods: today, yesterday, week (7 days), month (30 days, the default), quarter (90 days), year (12 months), all.

## Access and privacy

Each entity uses the same access rule and tenant scope as its page: fleet, drivers and routes as Fleet & routes; trips
as Departures; incidents as the control room (own operators plus incidents granted to an agency); money as Finance
(`financeScope`); organisations as the viewer's memberships. Nothing personal is selected: no passenger or driver
names, phones, NIN or free text. Every tool call is logged in `ai_calls` as metadata only.

Tests: `tests/ai-analytics.test.ts` (23 routed questions, scoping, privacy, the answer loop with a stubbed model, and
three live questions that run only when `REPLICATE_API_TOKEN` is set).
