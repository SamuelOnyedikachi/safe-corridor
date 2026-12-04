import { chromium } from "playwright";
import fs from "fs";
const BASE = "http://localhost:3456", OUT = "/workspace/safecorridor-shots";
let n = 600;
const ADMIN = process.env.SUPER_ADMIN_USERNAME ?? "oluebube", PW = process.env.SUPER_ADMIN_PASSWORD;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Africa/Lagos" });
const page = await ctx.newPage();
const log = [];
page.on("pageerror", (e) => log.push(`pageerror ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") log.push(`console ${m.text().slice(0, 200)}`); });
const shot = async (name, wait = 1200) => { await page.waitForTimeout(wait); const f = `${OUT}/${n++}-${name}.png`; await page.screenshot({ path: f }); console.log("shot", f, page.url().replace(BASE, "")); };
await page.goto(BASE + "/login"); await page.fill("#u", ADMIN); await page.fill("#p", PW);
await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("form button")]);
// 1 control room cards
await page.goto(BASE + "/control", { waitUntil: "load" }); await page.waitForTimeout(5000);
await shot("control-room-count-cards-icons", 500);
const cards = await page.locator("[data-testid^=cr-card-]").count(); console.log("cards", cards);
// 2 drill-down from a card (prefer one with items)
let pick = "road";
for (const k of ["alerts", "road", "boarding", "stale", "advisories"]) { const t = await page.locator(`[data-testid=cr-card-${k}]`).innerText().catch(() => "0"); if (/^\s*[1-9]/.test(t)) { pick = k; break; } }
await page.click(`[data-testid=cr-card-${pick}]`); await shot(`control-room-card-drilldown-${pick}`, 1000);
// 3 dashboard + drill
await page.goto(BASE + "/dashboard", { waitUntil: "load" });
await shot("dashboard-numbers-drill", 800);
await page.locator("a[href^='/drill/trips']").first().click(); await page.waitForURL(/\/drill\/trips/); await shot("dashboard-drilldown-trips", 800);
// 4 reports
await page.goto(BASE + "/reports", { waitUntil: "load" }); await shot("reports-numbers-drill", 800);
await page.locator("a[href^='/drill/']").first().click(); await page.waitForURL(/\/drill\//); await shot("reports-drilldown", 800);
// 5 pagination with custom size, on a long list
await page.goto(BASE + "/admin/audit", { waitUntil: "load" });
await page.waitForSelector("[data-testid=page-size]", { timeout: 10000 });
await page.selectOption("[data-testid=page-size]", "custom");
await page.fill("[data-testid=page-size-custom]", "15");
await page.waitForTimeout(300);
await shot("pagination-custom-size-picker", 300);
await page.click("form:has([data-testid=page-size-custom]) button"); await page.waitForURL(/size=15/); await shot("pagination-custom-size-15-audit", 1200);
// 6 remembered on another page
await page.goto(BASE + "/admin/staff", { waitUntil: "load" });
await shot("pagination-size-remembered-staff", 1200);
console.log("size select:", await page.locator("[data-testid=page-size]").evaluate((e) => e.options[e.selectedIndex].text).catch(() => "n/a"));
console.log("range:", await page.locator("[data-testid=page-range]").first().innerText().catch(() => "n/a"));
fs.writeFileSync(`${OUT}/console-errors-drill.txt`, log.join("\n"));
console.log("errors", log.length);
await browser.close();
