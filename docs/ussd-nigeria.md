# USSD in Nigeria (all four networks)

Safe Corridor's `/api/ussd` endpoint already speaks the common Africa's Talking-style callback (`sessionId`, `phoneNumber`, `text`, replies starting `CON` or `END`). It is off until `USSD_ENABLED=true`. When `USSD_CALLBACK_SECRET` is set, the callback URL must include `?token=` (or send `X-USSD-Token`). Trip status uses the same delayed, town-level view as `/status`. Booking over USSD is not built.

To give travellers one code that works on **MTN, Airtel, Glo and 9mobile (T2)**, you go through a licensed aggregator (or hold your own NCC Value Added Service licence and short-code assignment). You do not apply to each network separately if the aggregator already interconnects with all four.

## Shared vs dedicated codes

- **Shared.** A channel on the aggregator's parent code, for example `*384*12#`. Cheaper and faster. Good for a pilot. Harder to advertise as a brand asset because the parent code is not yours.
- **Dedicated.** Your own short code, for example `*347#`, used on every network. Costs more and needs an NCC short-code assignment (and usually a VAS licence) plus integration with each telco, which the aggregator handles.

## NCC approval

A **Value Added Service** licence is a prerequisite for your own short code, unless you are a CBN-licensed mobile-money operator. Short codes are assigned for one year and renewed. The application form and processing fees are small (₦1,000 form and ₦10,000 processing; the code itself is allocated without a separate NCC charge in the current consumer FAQ), but the VAS licence is not: "Content Services using Short Code" is listed at ₦500,000 for five years, and an aggregator licence is listed at ₦10,000,000 for five years.

Most product teams do **not** apply for their own VAS licence first. They contract an aggregator that already holds one, and the aggregator files the short-code paperwork.

Official pages:

- Short-code FAQ: https://consumer.ncc.gov.ng/information-education/faqs/11-short-codes
- Licence fees: https://old.ncc.gov.ng/licensing-regulation/licensing/fees-pricing

End-user USSD session charges on the networks are a separate matter (the NCC has a USSD pricing determination). Your aggregator will quote setup, monthly maintenance and per-session fees on top.

## Providers that already fit a Next.js callback

These four can put a code on all four Nigerian networks and POST to an HTTPS webhook, which is what `/api/ussd` expects.

1. **Africa's Talking** — closest fit; the current callback shape matches their API. Official product and pricing: https://africastalking.com/ussd and https://africastalking.com/pricing. Nigeria setup notes: https://help.africastalking.com/en/articles/2298228-how-do-i-get-a-ussd-code-in-nigeria and https://help.africastalking.com/en/articles/8167106-ussd-nigeria. Developer docs: https://developers.africastalking.com/docs/ussd. **Shared:** they say the shared code is connected on MTN, Airtel, Glo and 9mobile/T2, setup is free, monthly maintenance is ₦53,750 (ex VAT), and go-live is typically 24–48 hours after KYC (certificate of incorporation, request letter, a valid ID). **Dedicated:** raised on all four telcos; NCC fee about ₦11,500 via Remita, then Africa's Talking acquisition and integration about ₦200,000, monthly maintenance ₦70,000 + VAT, plus telco connection fees (they quote ₦500,000 to connect MTN for all sectors, and a higher 9mobile/T2 fee for financial institutions). Dedicated lead time is typically **3–6 months** (NCC assignment plus telco integration).

2. **Infobip** — enterprise CPaaS with USSD in Nigeria across the major networks and a webhook API. Official site: https://www.infobip.com/ and USSD product: https://www.infobip.com/ussd. Pricing and lead time are quoted per contract, not published. A better fit if you already use Infobip for SMS or want a formal SLA.

3. **VAS2Nets** — Nigerian VAS aggregator, listed as a WASPAN member, used for NCC short-code processing and USSD. Official site: https://www.vas2nets.com/. Ask them for a shared or dedicated code on all four networks and an HTTP callback. Lead time and fees are commercial.

4. **HollaTags** — Nigerian aggregator for SMS, voice, USSD and carrier billing, with direct telco connections. Official site: https://hollatags.com/ (company: https://hollatags.com/company/). Ask for a nationwide USSD short code and a webhook. Published third-party guides have mentioned a low per-session rate on shared infrastructure; confirm current figures with them.

**Termii**, which Safe Corridor already uses for SMS, is an SMS, OTP and WhatsApp API. It is not a USSD short-code aggregator.

For a first nationwide pilot, **Africa's Talking shared code** is the usual starting point: it is the cheapest, it is live in a day or two after KYC, and the app would only need `USSD_ENABLED=true`, the callback URL `https://sc.collab.name.ng/api/ussd?token=…`, and `USSD_CALLBACK_SECRET`. Move to a dedicated code later if you want a short, memorable number on every network.
