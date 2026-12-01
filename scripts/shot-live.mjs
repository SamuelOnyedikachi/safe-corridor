// Screenshots of the map-first home. Usage: BASE=http://localhost:3100 OUT=/workspace/safecorridor-shots START=17 node scripts/shot-live.mjs
import { chromium } from "playwright";
import fs from "fs";
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "./shots";
let n = Number(process.env.START ?? 17);
const ADMIN = process.env.SUPER_ADMIN_USERNAME ?? "oluebube", PW = process.env.SUPER_ADMIN_PASSWORD;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const log = [];
async function ctxFor(viewport, mobile = false) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, timezoneId: "Africa/Lagos" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.push(`pageerror ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") log.push(`console ${m.text().slice(0, 200)}`); });
  return { ctx, page };
}
const shot = async (page, name, wait = 1200) => { await page.waitForTimeout(wait); const f = `${OUT}/${n++}-${name}.png`; await page.screenshot({ path: f }); console.log("shot", f); };
async function login(page) {
  await page.goto(BASE + "/login"); await page.fill("#u", ADMIN); await page.fill("#p", PW);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("form button")]);
}

// Super admin: switch demo on (one click in the dock), then the live view.
{ const { ctx, page } = await ctxFor({ width: 1280, height: 800 });
  await login(page);
  await page.goto(BASE + "/", { waitUntil: "load" }); await page.waitForTimeout(4000);
  const demoBtn = page.locator("nav[aria-label='Map tools'] button", { hasText: /Demo (on|off)/ });
  if (await demoBtn.textContent().then((t) => t.includes("Demo on"))) { await demoBtn.click(); await page.waitForSelector("nav >> text=Demo off", { timeout: 120000 }); await page.waitForTimeout(1500); }
  await demoBtn.click(); await page.waitForSelector("nav >> text=Demo on", { timeout: 120000 });
  await page.reload({ waitUntil: "load" }); await page.waitForTimeout(6000);
  await shot(page, "home-superadmin-live-desktop", 500);
  await page.fill("input[aria-label='Search the map']", "Lag"); await shot(page, "search-autocomplete", 600);
  await page.keyboard.press("Escape");
  const vid = await page.evaluate(async () => { const j = await (await fetch("/api/public/live")).json(); return j.vehicles.find((v) => v.status === "on_route" && v.origin === "Lagos" && v.destination === "Abuja")?.code ?? j.vehicles.find((v) => v.status === "on_route").code; });
  await page.fill("input[aria-label='Search the map']", vid); await page.waitForTimeout(400); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter");
  await shot(page, "vehicle-detail-live", 3500);
  await page.click("text=Follow"); await shot(page, "vehicle-follow-moving", 6000);
  await page.click("button[aria-label='Close details']");
  await page.click("nav[aria-label='Map tools'] >> text=Filters"); await shot(page, "dock-filters", 500);
  await page.click("nav[aria-label='Map tools'] >> text=Map"); await shot(page, "dock-map-style", 500);
  await page.click("nav[aria-label='Map tools'] >> text=Map");
  await ctx.close(); }

// Public (not signed in): delayed, masked, no codes.
{ const { ctx, page } = await ctxFor({ width: 1280, height: 800 });
  await page.goto(BASE + "/", { waitUntil: "load" }); await page.waitForTimeout(6000);
  await shot(page, "home-public-delayed-desktop", 500);
  await page.fill("input[aria-label='Search the map']", "Kogo"); await page.waitForTimeout(300); await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  const box = await page.evaluate(() => { const c = document.querySelector("canvas"); const r = c.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  void box;
  await page.fill("input[aria-label='Search the map']", "LSR"); await page.waitForTimeout(400); await page.keyboard.press("Enter");
  await shot(page, "vehicle-detail-public", 3500);
  await page.click("button[aria-label='Close details']");
  await page.click("button[aria-label='Close Busiest corridors']"); await page.click("button[aria-label='Collapse Network now']");
  await page.click("nav[aria-label='Map tools'] >> text=Widgets"); await shot(page, "widgets-closed-restore", 500);
  await page.click("text=Restore all");
  await ctx.close(); }

// Mobile, public.
{ const { ctx, page } = await ctxFor({ width: 390, height: 844 }, true);
  await page.goto(BASE + "/", { waitUntil: "load" }); await page.waitForTimeout(6000);
  await shot(page, "home-public-mobile", 500);
  await page.fill("input[aria-label='Search the map']", "ABJ"); await page.waitForTimeout(400); await page.keyboard.press("Enter");
  await shot(page, "vehicle-detail-mobile", 3500);
  await ctx.close(); }

await browser.close();
fs.writeFileSync(`${OUT}/console-errors-live.txt`, log.join("\n"));
console.log(`done, ${log.length} console messages logged`);
