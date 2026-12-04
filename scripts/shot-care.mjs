// Screenshots of private trips, OSM landmarks, senatorial districts and ambulances.
// Usage: BASE=http://localhost:3100 OUT=/workspace/safecorridor-shots START=500 DEMO_ACCOUNT_PASSWORD=… SUPER_ADMIN_PASSWORD=… INCIDENT=<id> node scripts/shot-care.mjs
import { chromium } from "playwright";
import fs from "fs";
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "./shots";
let n = Number(process.env.START ?? 500);
const ADMIN = process.env.SUPER_ADMIN_USERNAME ?? "oluebube", PW = process.env.SUPER_ADMIN_PASSWORD, DEMO = process.env.DEMO_ACCOUNT_PASSWORD, INC = process.env.INCIDENT;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const log = [];
async function ctxFor(viewport, mobile = false) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, timezoneId: "Africa/Lagos", permissions: ["geolocation"], geolocation: { latitude: 8.49, longitude: 4.57 } });
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  page.on("pageerror", (e) => log.push(`pageerror ${page.url()} ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") log.push(`console ${page.url()} ${m.text().slice(0, 200)}`); });
  return { ctx, page };
}
const shot = async (page, name, wait = 1200, full = false) => { await page.waitForTimeout(wait); const f = `${OUT}/${n++}-${name}.png`; await page.screenshot({ path: f, fullPage: full }); console.log("shot", f); };
async function login(page, u, p) {
  await page.goto(BASE + "/login"); await page.fill("#u", u); await page.fill("#p", p);
  await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click("form button")]);
}

// Super admin: landmark review, landmarks, ambulances, settings, incident, live map senatorial districts.
{ const { ctx, page } = await ctxFor({ width: 1280, height: 860 });
  await login(page, ADMIN, PW);
  await page.goto(BASE + "/admin/landmarks/review?kind=hospital"); await shot(page, "landmark-review-hospitals", 800);
  await page.locator("[data-testid=review-row]").first().locator("summary").click().catch(() => {}); await shot(page, "landmark-review-row-open", 600);
  for (const k of ["hospital", "health"]) {
    await page.goto(BASE + `/admin/landmarks/review?kind=${k}`);
    const b = page.locator("button", { hasText: /^Approve all \d+ pending/ });
    if (await b.count()) { await b.first().click(); await page.waitForSelector("text=/Approved \\d+/", { timeout: 60000 }).catch(() => {}); }
  }
  await page.goto(BASE + "/admin/landmarks"); await shot(page, "landmarks-osm-kinds", 800);
  await page.goto(BASE + "/admin/landmarks/review?status=approved&kind=government"); await shot(page, "landmark-review-government", 800);
  if (INC) {
    await page.goto(BASE + `/incidents/${INC}`); await page.waitForTimeout(3000);
    await page.locator("text=Nearest help").first().scrollIntoViewIfNeeded().catch(() => {}); await shot(page, "incident-nearest-help-kinds", 1500);
    await page.locator("[data-testid=ambulance-panel]").scrollIntoViewIfNeeded().catch(() => {}); await shot(page, "incident-ambulance-panel", 800);
    const d = page.locator("[data-testid=ambulance-dispatch]").first();
    if (await d.count()) { await d.click(); await page.waitForTimeout(2500); await page.locator("[data-testid=ambulance-panel]").scrollIntoViewIfNeeded().catch(() => {}); await shot(page, "incident-ambulance-dispatched", 800); }
  }
  await page.goto(BASE + "/admin/ambulances"); await shot(page, "admin-ambulance-queue", 800);
  await page.goto(BASE + "/admin/settings"); await page.locator("text=Private trips, hospitals and ambulances").first().scrollIntoViewIfNeeded(); await shot(page, "settings-private-hospital-ambulance", 600);
  await page.goto(BASE + "/control"); await page.waitForTimeout(5000);
  const pill = page.locator("[data-testid=private-pill]").first();
  if (await pill.count()) await pill.scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, "control-room-private-pill", 800);
  await page.goto(BASE + "/", { waitUntil: "load" }); await page.waitForTimeout(6000);
  await page.click("button[aria-label='Toggle tool panel']"); await page.waitForTimeout(500);
  await page.fill("input[aria-label='Search area']", "Abia North"); await shot(page, "senatorial-search", 800);
  await page.locator("ul >> button", { hasText: "Abia North" }).first().click(); await shot(page, "senatorial-abia-north-marked", 3000);
  await page.locator("[data-testid=senatorial-picker]").focus(); await page.waitForTimeout(1500);
  await page.selectOption("[data-testid=senatorial-picker]", { label: "Kogi West" }); await shot(page, "senatorial-kogi-west-picked", 3000);
  await ctx.close(); }

// Private traveller (mobile PWA): My car tab with live track, SOS tab, history; share page.
{ const { ctx, page } = await ctxFor({ width: 390, height: 844 }, true);
  await login(page, "traveller.sc", DEMO);
  await page.goto(BASE + "/app/passenger?tab=drive"); await page.waitForTimeout(5000); await shot(page, "private-traveller-active-trip", 800);
  await shot(page, "private-traveller-full", 300, true);
  await page.locator("[data-testid=private-history]").scrollIntoViewIfNeeded().catch(() => {}); await shot(page, "private-traveller-history", 600);
  await page.click("[data-testid=private-checkin]").catch(() => {}); await page.waitForTimeout(1500);
  const share = page.locator("button", { hasText: /^Share/ }).first();
  let url = null;
  if (await share.count()) { await share.click(); await page.waitForTimeout(2000); url = await page.evaluate(() => (document.body.innerText.match(/https?:\/\/\S+\/share\/[\w-]+/) ?? [null])[0]); await shot(page, "private-traveller-share-link", 300); }
  await page.goto(BASE + "/app/passenger?tab=sos"); await shot(page, "private-traveller-sos-tab", 1500);
  if (url) { const p2 = await ctx.newPage(); await p2.goto(url.replace(/^https?:\/\/[^/]+/, BASE)); await shot(p2, "share-view-family", 2500); }
  await ctx.close(); }

// Ambulance crew app (mobile) and the public join form.
{ const { ctx, page } = await ctxFor({ width: 390, height: 844 }, true);
  await login(page, "ambulance.sc", DEMO);
  await page.goto(BASE + "/app/ambulance"); await shot(page, "ambulance-app-jobs", 2500);
  const acc = page.locator("[data-testid=job-accept]").first();
  if (await acc.count()) { await acc.click(); await page.waitForTimeout(2500); await shot(page, "ambulance-app-accepted", 500); }
  await ctx.close(); }
{ const { ctx, page } = await ctxFor({ width: 1280, height: 900 });
  await page.goto(BASE + "/ambulance/join"); await shot(page, "ambulance-join-form", 1500, true);
  await ctx.close(); }

await browser.close();
fs.writeFileSync(`${OUT}/console-errors-care.txt`, log.join("\n"));
console.log(`done, ${log.length} console messages logged`);
