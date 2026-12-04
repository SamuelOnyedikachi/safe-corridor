// End-to-end walkthrough of docs/test-walkthrough.md with screenshots (60+).
// Usage (against a TEST database seeded with `npm run db:seed:demo`):
//   BASE=http://localhost:3456 OUT=/workspace/safecorridor-shots DEMO_ACCOUNT_PASSWORD=... [E2E_DATABASE_URL=postgres://...] node scripts/e2e-walkthrough.mjs
// The password is read from the environment only. E2E_DATABASE_URL (optional, test databases only) lets the run
// fast-forward the arrival clock so the missing-passenger check fires without waiting 30 minutes.
import { chromium } from "playwright";
import fs from "fs";
const BASE = process.env.BASE ?? "http://localhost:3456";
const OUT = process.env.OUT ?? "./shots";
const PW = process.env.DEMO_ACCOUNT_PASSWORD;
if (!PW) { console.error("Set DEMO_ACCOUNT_PASSWORD"); process.exit(2); }
const mail = (s) => `${s}.sc@collab.name.ng`;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const log = [], results = [];
let n = Number(process.env.START ?? 60), sessions = 0;
const DESK = { width: 1440, height: 900 }, PHONE = { width: 400, height: 860 };

async function session(user, { viewport = DESK, app = null, geo = { latitude: 4.8156, longitude: 7.0498 } } = {}) {
  // Each session gets its own client address (X-Forwarded-For, honoured with TRUSTED_PROXY_HOPS=1) so the per-IP login limit
  // (10 per 10 minutes) does not trip when one machine signs in as many accounts.
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `10.77.${Math.floor(sessions / 250)}.${(sessions++ % 250) + 1}` }, viewport, geolocation: geo, permissions: ["geolocation"], timezoneId: "Africa/Lagos" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.push(`[${user}] pageerror ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") log.push(`[${user}] console ${m.text().slice(0, 200)}`); });
  if (user) {
    await page.goto(BASE + (app ? `/app/${app}/login` : "/login"));
    await page.fill("#u", mail(user)); await page.fill("#p", PW);
    await Promise.all([page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 30000 }), page.locator("form button[type=submit], form button").first().click()]);
  }
  return { ctx, page };
}
async function shot(page, name, { full = false, wait = 1200 } = {}) {
  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(wait);
  const file = `${OUT}/${n++}-${name}.png`;
  await page.screenshot({ path: file, fullPage: full });
  console.log("shot", file, page.url().replace(/t=[^&]+/, "t=…"));
  return file;
}
async function step(name, fn) {
  try { await fn(); results.push(`PASS ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n")[0]}`); console.error("FAIL", name, e.message); }
}
const expectVisible = async (loc, what, timeout = 20000) => { await loc.first().waitFor({ state: "visible", timeout }).catch(() => { throw new Error(`${what} not visible`); }); };

const state = {};

// 1. Super admin: CisTech read setting and verification steps.
await step("settings: CisTech notice and verification", async () => {
  const { ctx, page } = await session("superadmin");
  await page.goto(BASE + "/admin/settings");
  await expectVisible(page.getByTestId("cistech-notice"), "CisTech notice");
  await expectVisible(page.getByTestId("verify-ninCapture"), "verification selects");
  await page.getByTestId("cistech-notice").scrollIntoViewIfNeeded();
  await shot(page, "settings-cistech-verification", { full: true });
  await ctx.close();
});

// 2. Park clerk: boarding form with optional NIN and checks.
await step("boarding: walk-in passengers with and without NIN", async () => {
  const { ctx, page } = await session("clerk");
  await page.goto(BASE + "/park");
  await page.getByText("SC-DEMO", { exact: false }).first().click();
  await page.waitForURL(/\/park\/trips\//);
  state.trip1 = page.url().split("/park/trips/")[1].split(/[?#]/)[0];
  state.code = (await page.locator("body").innerText()).match(/SC-DEMO-\d+/)[0];
  const f = page.locator("form").filter({ has: page.locator('input[name="nokName"]') });
  await f.locator('input[name="name"]').fill("Ada Walkin (demo)");
  await f.locator('input[name="phone"]').fill("08030009201");
  await f.locator('input[name="nin"]').fill("12345678901");
  await f.locator('input[name="nokName"]').fill("Uche Walkin");
  await f.locator('input[name="nokPhone"]').fill("08050009201");
  await f.locator('select[name="paymentMethod"]').selectOption("cash");
  await f.locator('input[name="photoIdSeen"]').check();
  await f.locator('select[name="photoIdType"]').selectOption({ index: 1 });
  await f.locator('input[name="consent"]').check();
  await shot(page, "boarding-form-optional-nin", { full: true, wait: 300 });
  await f.locator("button", { hasText: "Add to manifest" }).click();
  await page.getByText("Seat 1 added.").waitFor({ timeout: 20000 });
  // Second walk-in without NIN: never blocked.
  await f.locator('input[name="name"]').fill("Bayo NoNin (demo)");
  await f.locator('input[name="phone"]').fill("08030009202");
  await f.locator('input[name="nokName"]').fill("Kemi NoNin");
  await f.locator('input[name="nokPhone"]').fill("08050009202");
  await f.locator('input[name="consent"]').check();
  await f.locator("button", { hasText: "Add to manifest" }).click();
  await page.getByText("Seat 2 added.").waitFor({ timeout: 20000 });
  await page.locator("button", { hasText: "NOK confirmed" }).first().click().catch(() => {});
  await page.waitForTimeout(1500);
  await expectVisible(page.getByTestId("checks"), "checks per passenger");
  await page.getByTestId("checks").first().scrollIntoViewIfNeeded();
  await shot(page, "boarding-checks-per-passenger", { full: true });
  await ctx.close();
});

// 3. Passenger books online and pays (mock gateway).
await step("booking: seat hold and mock payment", async () => {
  const { ctx, page } = await session(null, { viewport: PHONE });
  await page.goto(BASE + `/book/${state.trip1}`);
  await page.getByTestId("seat-map").locator("button:not([disabled])").nth(5).click();
  await page.fill('input[name="name"]', "Chioma Online (demo)");
  await page.fill('input[name="phone"]', "08030009203");
  await page.fill('input[name="nokName"]', "Obi Online");
  await page.fill('input[name="nokPhone"]', "08050009203");
  await page.check('input[name="consent"]');
  await shot(page, "booking-seat-map", { full: true, wait: 300 });
  await Promise.all([page.waitForURL(/\/pay\/mock\//, { timeout: 20000 }), page.locator("button", { hasText: /Hold seat/ }).click()]);
  await shot(page, "booking-mock-gateway", { wait: 500 });
  await Promise.all([page.waitForURL(/\/book\/done/, { timeout: 20000 }), page.locator("button", { hasText: "Pay (test)" }).click()]);
  await expectVisible(page.getByTestId("booking-result"), "booking result");
  await shot(page, "booking-paid", { wait: 500 });
  state.onlineTicket = await page.locator('a[href^="/ticket/"]').first().getAttribute("href");
  await page.goto(BASE + state.onlineTicket);
  await expectVisible(page.getByTestId("boarding-qr"), "ticket QR");
  await shot(page, "ticket-qr", { full: true, wait: 500 });
  await ctx.close();
});

// 4. Boarding agent app: scan the online ticket.
await step("agent app: scan ticket to board", async () => {
  const { ctx, page } = await session("clerk", { viewport: PHONE, app: "agent" });
  await page.goto(BASE + "/app/agent?tab=scan");
  const sc = page.getByTestId("scanner");
  await sc.locator("input").fill(BASE + state.onlineTicket);
  await sc.locator("button", { hasText: "Enter" }).click();
  await page.waitForTimeout(2000);
  await shot(page, "agent-app-scan-boarded", { wait: 300 });
  await page.goto(BASE + `/app/agent?trip=${state.trip1}`);
  await shot(page, "agent-app-trip", { full: true });
  await ctx.close();
});

// 5. Departure: manifest closes, locks, PDF + SHA-256.
await step("departure: manifest sealed", async () => {
  const { ctx, page } = await session("clerk");
  await page.goto(BASE + `/park/trips/${state.trip1}`);
  await page.locator("button", { hasText: "Depart now" }).click();
  await page.waitForTimeout(2500);
  await page.reload();
  await expectVisible(page.getByText(/SHA-256/i), "manifest seal");
  await shot(page, "departure-manifest-sealed", { full: true });
  const r = await page.request.get(BASE + `/api/trips/${state.trip1}/manifest.pdf`);
  if (r.status() !== 200 || !(await r.body()).subarray(0, 5).toString().startsWith("%PDF")) throw new Error(`manifest.pdf ${r.status()}`);
  await ctx.close();
});

// 6. Live tracking: drivers 2 and 3 share GPS near Okene; driver 2 presses panic.
let d3;
await step("driver 2 panic (driver app)", async () => {
  const d2 = await session("driver2", { viewport: PHONE, app: "driver", geo: { latitude: 7.7053, longitude: 6.5410 } });
  d3 = await session("driver3", { viewport: PHONE, app: "driver", geo: { latitude: 7.6951, longitude: 6.5208 } });
  for (const d of [d2, d3]) { await d.page.goto(BASE + "/app/driver"); await d.page.locator("button", { hasText: "Start" }).click().catch(() => {}); }
  await d2.page.waitForTimeout(2000);
  await d2.page.locator("button", { hasText: "PANIC" }).click();
  await shot(d2.page, "driver-panic-countdown", { wait: 1500 });
  await d2.page.waitForTimeout(11000);
  await shot(d2.page, "driver-panic-sent", { wait: 500 });
  await d2.ctx.close();
});

await step("driver 3 proximity banner and acknowledge", async () => {
  const b = d3.page.getByTestId("proximity-banner");
  await expectVisible(b, "proximity banner", 60000);
  await shot(d3.page, "driver3-proximity-banner", { wait: 500 });
  await b.locator("button", { hasText: "Acknowledge" }).first().click();
  await d3.page.waitForTimeout(1500);
  await shot(d3.page, "driver3-acknowledged", { wait: 300 });
  await d3.ctx.close();
});

// 7. Control room: incident, nearby vehicles, escalation and handling.
await step("control room and incident with nearby vehicles", async () => {
  const { ctx, page } = await session("control");
  await page.goto(BASE + "/control");
  await expectVisible(page.getByTestId("cr-nearby"), "control-room nearby line", 30000);
  await shot(page, "control-room-nearby", { wait: 4000 });
  state.incident = await page.evaluate(async () => { const j = await (await fetch("/api/live?once=1")).json(); return (j.incidents.find((i) => /panic/i.test(i.trigger)) ?? j.incidents[0])?.id; });
  await page.goto(BASE + `/incidents/${state.incident}`);
  await expectVisible(page.getByTestId("nearby-vehicles"), "nearby vehicles");
  await page.locator("button", { hasText: /^Acknowledge$/ }).click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.locator("textarea").fill("Called driver 2, no answer. Treating as real.");
  await page.locator("button", { hasText: /^Confirm/ }).first().click().catch(() => {});
  await page.waitForTimeout(2500);
  await page.reload();
  await page.getByTestId("nearby-vehicles").scrollIntoViewIfNeeded();
  await shot(page, "incident-nearby-vehicles", { full: true, wait: 4000 });
  await ctx.close();
});

// 8. Agency (auto-fed by severity/state): acknowledge, dispatch, comms.
await step("agency acknowledge, dispatch and comms", async () => {
  const { ctx, page } = await session("police", { viewport: PHONE, app: "agency" });
  await page.goto(BASE + "/app/agency");
  await expectVisible(page.getByTestId("agency-incident"), "agency alert", 30000);
  await shot(page, "agency-app-alert", { full: true });
  await page.getByTestId("agency-incident").first().locator("button", { hasText: "Acknowledge" }).click();
  await page.waitForTimeout(1500);
  await ctx.close();
  const w = await session("police");
  await w.page.goto(BASE + `/incidents/${state.incident}`);
  const p = w.page.getByTestId("agency-panel");
  await expectVisible(p, "agency panel");
  await p.locator('input[placeholder^="Unit"]').fill("Patrol 3, Okene");
  await p.locator('input[placeholder="ETA min"]').fill("15");
  await p.locator("button", { hasText: "Dispatch" }).click();
  await w.page.waitForTimeout(1500);
  await p.locator('input[placeholder^="Message to everyone"]').fill("Patrol 3 leaving Okene now. Keep driver 3 back.");
  await p.locator("button", { hasText: "Send" }).click();
  await w.page.waitForTimeout(2000);
  await w.page.reload();
  await w.page.getByTestId("agency-panel").scrollIntoViewIfNeeded();
  await shot(w.page, "incident-agency-dispatch-comms", { full: true });
  await w.ctx.close();
});

// 9. Resolve with the timeline.
await step("resolve incident", async () => {
  const { ctx, page } = await session("control");
  await page.goto(BASE + `/incidents/${state.incident}`);
  await page.locator("textarea").fill("Patrol 3 on scene. Vehicle robbed, no injuries. Passengers continued with escort.");
  await page.locator("button", { hasText: /^Close/ }).click();
  await page.waitForTimeout(2500);
  await page.reload();
  await shot(page, "incident-closed-timeline", { full: true });
  await ctx.close();
});

// 10. Arrival, scan-out at the destination park, missing passenger.
await step("arrival and scan-out (park app)", async () => {
  const { ctx, page } = await session("parkmgr", { viewport: PHONE, app: "park" });
  await page.goto(BASE + "/app/park");
  await expectVisible(page.getByTestId("park-trip"), "arrivals list");
  const card = page.getByTestId("park-trip").filter({ hasText: state.code });
  await card.locator("button", { hasText: "Mark arrived" }).click();
  await page.waitForTimeout(2000);
  await page.reload();
  await shot(page, "park-app-arrivals", { full: true });
  await page.goto(BASE + "/app/park?tab=scan");
  const sc = page.getByTestId("scanner");
  await sc.locator("input").fill(BASE + state.onlineTicket);
  await sc.locator("button", { hasText: "Enter" }).click();
  await page.waitForTimeout(2000);
  await shot(page, "park-app-scanned-out", { wait: 300 });
  await ctx.close();
});

await step("missing passenger after arrival", async () => {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("skipped: set E2E_DATABASE_URL to fast-forward the arrival clock");
  if (!/test|e2e/.test(url)) throw new Error("refusing: not a test database");
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1 });
  await sql`update trips set arrived_at = now() - interval '45 minutes' where id = ${state.trip1}`;
  let hit = [];
  for (let i = 0; i < 20 && !hit.length; i++) { await new Promise((r) => setTimeout(r, 3000)); hit = await sql`select id from incidents where trip_id = ${state.trip1} and trigger = 'missing_passenger'`; }
  await sql.end();
  if (!hit.length) throw new Error("no missing_passenger incident");
  const { ctx, page } = await session("control");
  await page.goto(BASE + `/incidents/${hit[0].id}`);
  await shot(page, "missing-passenger-incident", { full: true });
  await ctx.close();
});

// 11. Finance: 5% fee ledger, daily settlement, mock payout.
await step("finance settlement", async () => {
  const { ctx, page } = await session("finance");
  await page.goto(BASE + "/finance");
  // Settle today's fares (the form defaults to yesterday, which the worker settles automatically after 02:00 WAT).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  await page.fill('input[name="day"]', today);
  await page.locator("button", { hasText: "Run settlement" }).click();
  await page.waitForTimeout(3000);
  await page.reload();
  await expectVisible(page.getByTestId("statements"), "statements");
  if (!(await page.getByTestId("statements").innerText()).includes("Demo Corridor Lines")) throw new Error("no statement for the demo operator");
  await shot(page, "finance-settlement", { full: true });
  await ctx.close();
});

// 12. Role apps: passenger tickets, manifests; public feed never shows nearby vehicles.
await step("passenger app and app manifests", async () => {
  const { ctx, page } = await session("passenger1", { viewport: PHONE, app: "passenger" });
  await page.goto(BASE + "/app/passenger");
  await shot(page, "passenger-app-tickets", { full: true });
  await page.goto(BASE + "/app/passenger?tab=sos");
  await shot(page, "passenger-app-sos");
  for (const s of ["driver", "agent", "passenger", "agency", "park"]) {
    const m = await (await page.request.get(BASE + `/app/${s}/manifest.webmanifest`)).json();
    if (m.start_url !== `/app/${s}` || !String(m.scope).startsWith(`/app/${s}`) || m.display !== "standalone") throw new Error(`manifest ${s}: ${JSON.stringify(m).slice(0, 120)}`);
  }
  const anon = await browser.newContext();
  const pub = await (await anon.request.get(BASE + "/api/live?once=1")).text();
  await anon.close();
  if (/nearby|warned/.test(pub)) throw new Error("public feed mentions nearby/warned");
  await ctx.close();
});

fs.writeFileSync(`${OUT}/e2e-results.txt`, results.join("\n") + "\n\nconsole/page errors:\n" + log.join("\n") + "\n");
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
