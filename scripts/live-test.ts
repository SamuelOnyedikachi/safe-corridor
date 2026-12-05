/**
 * Live configuration and optional ₦100 checkout check.
 * Usage (from the repo root, with .env or Coolify env already loaded):
 *   npm run live:test
 *   npm run live:test -- --pay 100
 *   npm run live:test -- --sms --to 23480XXXXXXXX
 *   npm run live:test -- --nin 12345678901 --name "Ada Okafor"
 *   npm run live:test -- --ingest
 *
 * Prints no secrets. --pay only opens a checkout; it does not complete a payment.
 */
import { readiness } from "../src/lib/ready";
import { providerName, paymentProvider, providerProblems } from "../src/lib/payments";
import { ninProvider, ninProblems } from "../src/lib/nin";
import { cleanNin } from "../src/lib/verification";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };

function section(title: string) { console.log(`\n== ${title} ==`); }

const r = readiness();
section("Configuration");
for (const line of r.lines) console.log("  " + line);
if (r.problems.length) console.log("  Set the missing variables in Coolify, then redeploy.");
if (!r.problems.length && !r.warnings.length) console.log("  All configured checks passed.");

if (flag("pay")) {
  section("Payment checkout");
  const missing = providerProblems();
  const naira = Number(opt("pay") ?? 100);
  if (missing.length) {
    console.log("  Cannot start a checkout: " + missing.join(", "));
    process.exitCode = 2;
  } else if (providerName() === "mock") {
    console.log("  PAYMENT_PROVIDER=mock. Switch to monnify (or paystack) for a real checkout, or pay on /pay/mock/<reference>.");
  } else if (!Number.isFinite(naira) || naira < 50) {
    console.log("  Use --pay with an amount in naira of at least 50 (for example --pay 100).");
    process.exitCode = 2;
  } else {
    const ref = `SC-LIVE-${Date.now().toString(36).toUpperCase()}`;
    const amountKobo = Math.round(naira * 100);
    const app = (process.env.APP_URL ?? "https://sc.collab.name.ng").replace(/\/$/, "");
    try {
      const init = await paymentProvider().initialize({
        reference: ref, amountKobo, name: "Safe Corridor live test",
        email: "live-test@collab.name.ng", callbackUrl: `${app}/book/done?reference=${encodeURIComponent(ref)}`,
        description: `Live test ₦${naira}`, metadata: { liveTest: true },
      });
      console.log(`  Provider: ${providerName()}`);
      console.log(`  Reference: ${ref}`);
      console.log(`  Amount: ₦${naira} (${amountKobo} kobo)`);
      console.log(`  Checkout: ${init.checkoutUrl}`);
      console.log("  Open the checkout, pay with a test card or transfer, then confirm the webhook at");
      console.log(`  ${app}/api/payments/webhook/${providerName()} received a signed event.`);
      console.log("  This script does not mark a booking paid (the reference is not a real seat hold).");
    } catch (e) {
      console.log("  Checkout failed: " + (e instanceof Error ? e.message : e));
      process.exitCode = 2;
    }
  }
}

if (flag("sms")) {
  section("Termii SMS");
  const to = (opt("to") ?? "").replace(/\D/g, "");
  if ((process.env.SMS_DRIVER ?? "log") !== "termii") console.log("  SMS_DRIVER is not termii; nothing was sent.");
  else if (!(process.env.TERMII_API_KEY ?? "").trim()) { console.log("  TERMII_API_KEY is not set."); process.exitCode = 2; }
  else if (!to) { console.log("  Pass --to with a Nigerian number, for example --to 23480XXXXXXXX"); process.exitCode = 2; }
  else {
    const from = process.env.TERMII_SENDER_ID ?? "SafeCorr";
    const body = "Safe Corridor test message. You can ignore this.";
    const res = await fetch((process.env.TERMII_BASE_URL ?? "https://v3.api.termii.com") + "/api/sms/send", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: process.env.TERMII_API_KEY, to, from, sms: body, type: "plain", channel: "dnd" }),
      signal: AbortSignal.timeout(15000),
    }).catch((e: Error) => e);
    if (res instanceof Error) { console.log("  Send failed: " + res.message); process.exitCode = 2; }
    else {
      const text = await res.text();
      console.log(`  HTTP ${res.status} (body omitted). ${res.ok ? "Check the handset." : "See Termii dashboard for the error."}`);
      if (!res.ok) { console.log("  " + text.slice(0, 200)); process.exitCode = 2; }
    }
  }
}

if (flag("nin")) {
  section("NIN lookup");
  const nin = cleanNin(opt("nin") ?? args.find((a) => /^\d{11}$/.test(a)) ?? "");
  const name = opt("name") ?? "";
  const problems = ninProblems();
  if (problems.length) { console.log("  " + problems.join("; ")); process.exitCode = 2; }
  else if (nin.length !== 11) { console.log("  Pass --nin with an 11-digit NIN (and optional --name)."); process.exitCode = 2; }
  else {
    const r = await ninProvider().verify(nin, name);
    console.log(`  Provider: ${r.provider}  status: ${r.status}${r.detail ? `  (${r.detail})` : ""}`);
    console.log("  The NIN itself is not printed.");
  }
}

if (flag("ingest")) {
  section("Tracker ingest");
  const app = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const secret = (process.env.INGEST_SHARED_SECRET ?? "").trim();
  if (secret.length < 16) { console.log("  INGEST_SHARED_SECRET must be at least 16 characters."); process.exitCode = 2; }
  else {
    console.log("  Point Traccar or flespi at this URL, and send the secret as the X-Ingest-Secret header:");
    console.log(`  POST ${app}/api/ingest/fix`);
    console.log("  Example body (replace IMEI and coordinates):");
    console.log('  {"imei":"TRACKER-IMEI","lat":9.07,"lon":7.49,"speedKph":62,"heading":12,"at":"2026-12-05T14:00:00+01:00"}');
    console.log("  A curl you can run (the secret is read from the environment, not printed):");
    console.log(`  curl -sS -X POST ${app}/api/ingest/fix -H "content-type: application/json" -H "X-Ingest-Secret: $INGEST_SHARED_SECRET" -d '{"imei":"TRACKER-IMEI","lat":9.07,"lon":7.49,"speedKph":0}'`);
  }
}

console.log("");
