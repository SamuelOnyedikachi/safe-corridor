// Screenshots of the geofencing pages: `node --env-file=.env scripts/shot-geofences.mjs` with the app on BASE (default :3461).
// Signs in with SUPER_ADMIN_USERNAME / SUPER_ADMIN_PASSWORD from the environment; never screenshots the login form.
import { chromium } from "playwright";
import fs from "fs";
import postgres from "postgres";
const BASE = process.env.SHOT_BASE ?? "http://localhost:3461", OUT = "/workspace/safecorridor-shots";
let n = 700;
const ADMIN = process.env.SUPER_ADMIN_USERNAME ?? "oluebube", PW = process.env.SUPER_ADMIN_PASSWORD;
fs.mkdirSync(OUT, { recursive: true });
const pg = postgres(process.env.DATABASE_URL, { max: 1 });
const zones = await pg`select id, name from geofences where is_demo order by name`;
const zid = (part) => zones.find((z) => z.name.includes(part))?.id;
const [trip] = await pg`select t.id from zone_events e join trips t on t.id = e.trip_id where e.outcome = 'alarm' order by e.at desc limit 1`;
await pg.end();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Africa/Lagos" });
const page = await ctx.newPage();
const log = [];
page.on("pageerror", (e) => log.push(`pageerror ${page.url()} ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") log.push(`console ${page.url()} ${m.text().slice(0, 200)}`); });
const shot = async (name, wait = 1200, full = false) => { await page.waitForTimeout(wait); const f = `${OUT}/${n++}-${name}.png`; await page.screenshot({ path: f, fullPage: full }); console.log("shot", f, page.url().replace(BASE, "")); };
await page.goto(BASE + "/login"); await page.fill("#u", ADMIN); await page.fill("#p", PW);
await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("form button")]);

await page.goto(BASE + "/admin/geofences", { waitUntil: "load" }); await shot("geofences-admin-list-map", 5000);
await page.goto(BASE + `/admin/geofences?edit=${zid("quarry")}`, { waitUntil: "load" }); await shot("geofences-edit-no-go-zone", 5000);
await page.goto(BASE + `/admin/geofences?edit=${zid("night restriction")}`, { waitUntil: "load" }); await shot("geofences-edit-restricted-night-hours", 5000);
await page.goto(BASE + `/admin/geofences/${zid("quarry")}`, { waitUntil: "load" }); await shot("geofence-detail-no-go-history", 4500, true);
await page.goto(BASE + `/admin/geofences/${zid("Okene bypass")}`, { waitUntil: "load" }); await shot("geofence-detail-watch-history", 4500, true);
await page.goto(BASE + "/drill/zone_events", { waitUntil: "load" }); await shot("zone-events-drilldown", 1500, true);
if (trip) { await page.goto(BASE + `/park/trips/${trip.id}#zones`, { waitUntil: "load" }); await page.locator("#zones").scrollIntoViewIfNeeded().catch(() => {}); await shot("trip-zone-history", 1500); }
await page.goto(BASE + "/drill/vehicles", { waitUntil: "load" }); await shot("vehicles-drill-zone-events-column", 1500);

// Live map with the geofence layer, flown to the trip that entered the no-go zone, then zoomed out a little.
await page.goto(BASE + "/" + (trip ? `?v=${trip.id}` : ""), { waitUntil: "load" }); await page.waitForTimeout(7000);
const canvas = page.locator("canvas").first();
const box = await canvas.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.wheel(0, 250); await page.waitForTimeout(400);
await page.waitForTimeout(2500);
await shot("live-map-geofence-layer", 500);
// Look for a zone under the cursor to show its hover card.
let found = false;
for (let y = 0.3; y <= 0.9 && !found; y += 0.04) for (let x = 0.25; x <= 0.7 && !found; x += 0.03) {
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 3 }); await page.waitForTimeout(220);
  found = await page.evaluate(() => [...document.querySelectorAll("[data-testid=map-hover]")].some((e) => /Geofence/.test(e.textContent ?? "")));
}
console.log("hover found", found);
await shot("live-map-geofence-hover", 600);
// Dock switch off.
await page.getByRole("button", { name: "Filters", exact: true }).first().click().catch(() => {});
await page.waitForTimeout(600);
const chip = page.getByRole("button", { name: "Geofences", exact: true });
if (await chip.count()) { await chip.first().click().catch(() => {}); await shot("live-map-geofences-switched-off", 1200); }

await page.goto(BASE + "/control", { waitUntil: "load" }); await page.waitForTimeout(5000);
const za = page.locator("[data-testid=zone-activity] summary");
if (await za.count()) { await za.click(); }
await shot("control-room-zone-activity", 800);
await page.goto(BASE + "/admin/settings", { waitUntil: "load" });
await page.locator("[data-testid=geofence-settings]").scrollIntoViewIfNeeded().catch(() => {});
await shot("settings-geofence-switches", 800);
fs.writeFileSync(`${OUT}/console-errors-geofences.txt`, log.join("\n"));
console.log("errors", log.length, log.slice(0, 10));
await browser.close();
