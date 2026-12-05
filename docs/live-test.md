# Live checks (Monnify, Paystack, Termii, NIN, tracker ingest)

Use this after the keys are in Coolify (or a local `.env`). The script prints **no secrets**.

```bash
# Inside the web container, or locally with .env loaded:
npm run live:test
```

That only reports configuration: which provider is selected, what is missing, and whether the live/sandbox URLs look inconsistent.

## Coolify variables to set

Set these on the compose resource, then **redeploy** so web and worker both see them.

| To test | Set |
|---|---|
| Site URL | `APP_URL=https://sc.collab.name.ng` |
| Monnify (primary) | `PAYMENT_PROVIDER=monnify`, `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`. Sandbox: `MONNIFY_BASE_URL=https://sandbox.monnify.com`. Live: `https://api.monnify.com`. |
| Paystack (secondary) | `PAYMENT_PROVIDER=paystack`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`. Test keys start `sk_test_` / `pk_test_`; live keys start `sk_live_` / `pk_live_`. |
| Termii SMS | `SMS_DRIVER=termii`, `TERMII_API_KEY`, `TERMII_SENDER_ID` (registered with Termii and the NCC). |
| NIN | `NIN_PROVIDER=prembly` plus `PREMBLY_API_KEY` and `PREMBLY_APP_ID`, or `NIN_PROVIDER=dojah` plus `DOJAH_API_KEY` and `DOJAH_APP_ID`. |
| Tracker ingest | `INGEST_SHARED_SECRET` (16+ characters). |

Webhook URLs to paste in the payment dashboards:

- Monnify: `https://sc.collab.name.ng/api/payments/webhook/monnify`
- Paystack: `https://sc.collab.name.ng/api/payments/webhook/paystack`

The app checks the HMAC-SHA512 signature on the raw body (`monnify-signature` or `x-paystack-signature`), stores each `reference + event` once, then re-verifies the transaction with the provider before marking a booking paid.

For client walkthroughs, keep `PAYMENT_PROVIDER=mock` so a test booking never takes real money.

## Monnify ₦100 checkout (sandbox or live)

```bash
npm run live:test -- --pay 100
```

The script asks Monnify (or Paystack) to start a ₦100 checkout and prints the URL. Open it, pay with a **test card** on sandbox (or a small live payment if you have switched the base URL to `https://api.monnify.com`). This is not a real seat hold, so the webhook will be signed and recorded but will not add a passenger. Then make a normal booking at `/book` and confirm that the webhook marks the seat paid.

## Termii SMS

```bash
npm run live:test -- --sms --to 23480XXXXXXXX
```

Sends one short test text through Termii's DND channel. Register the sender ID with Termii and the NCC first, or the message will be rejected.

## NIN

```bash
npm run live:test -- --nin 12345678901 --name "Ada Okafor"
```

Calls Prembly or Dojah (whichever `NIN_PROVIDER` is set to). Use a test NIN from the provider's sandbox. The script prints the status only, never the NIN.

A Data Protection Impact Assessment is still required before real passenger NINs are checked.

## Tracker ingest

```bash
npm run live:test -- --ingest
```

Prints the URL and a `curl` template. In Traccar or flespi, forward positions to `POST https://sc.collab.name.ng/api/ingest/fix` with header `X-Ingest-Secret` equal to `INGEST_SHARED_SECRET`. The IMEI on the device must match a vehicle in Safe Corridor. Fixes more than two minutes in the future are stored as late and do not move the trip.

There is no Teltonika or Queclink decoder in this repo: the gateway must already decode the tracker and POST JSON.
