// Screenshots of the main screens. Usage: BASE=http://localhost:3000 OUT=/workspace/safecorridor-shots node scripts/shot.mjs
import { chromium } from "playwright";
import fs from "fs";
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "./shots";
const PW = process.env.DEMO_ACCOUNT_PASSWORD || process.env.DEMO_PASSWORD;
if (!PW) { console.error("Set DEMO_ACCOUNT_PASSWORD (or DEMO_PASSWORD for map-simulation accounts). Passwords are not stored in the repo."); process.exit(2); }

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const log = [];

async function session(user, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, geolocation: { latitude: 9.45, longitude: 7.36 }, permissions: ["geolocation"], timezoneId: "Africa/Lagos" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.push(`[${user ?? "public"}] pageerror ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") log.push(`[${user ?? "public"}] console ${m.text().slice(0, 200)}`); });
  if (user) {
    await page.goto(BASE + "/login");
    await page.fill("#u", user); await page.fill("#p", user === "oluebube" ? (process.env.SUPER_ADMIN_PASSWORD || (() => { throw new Error("Set SUPER_ADMIN_PASSWORD"); })()) : PW);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("button[type=submit], form button")]);
  }
  return { ctx, page };
}
async function shot(page, name, path, waitMs = 1500) {
  if (path) await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(waitMs);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("shot", name, page.url());
}

{ const { ctx, page } = await session(null);
  await shot(page, "01-public-home", "/");
  await shot(page, "02-public-status", "/status/SC-7KQ2M");
  await shot(page, "03-login", "/login");
  await ctx.close(); }

{ const { ctx, page } = await session("central.desk");
  await shot(page, "04-control-central", null, 7000);
  await page.click("text=SC-A2K9P >> nth=0").catch(() => {});
  await shot(page, "05-control-alert-selected", null, 3500);
  await page.click("text=Trips").catch(() => {});
  await page.locator("aside button", { hasText: "SC-LB4DX" }).first().click().catch(() => {});
  await shot(page, "06-control-trip-drawer", null, 3500);
  const href = await page.evaluate(async () => { const r = await fetch("/api/live?once=1"); const j = await r.json(); return j.incidents[0]?.id; });
  if (href) { await shot(page, "07-incident", `/incidents/${href}`, 6000); await page.click("text=Open passenger manifest").catch(() => {}); await shot(page, "08-manifest-audited", null, 1000); }
  await ctx.close(); }

{ const { ctx, page } = await session("sunrise.clerk");
  await shot(page, "09-park", "/park");
  await page.click("text=SC-BRD3N");
  await shot(page, "10-boarding", null, 1000);
  const t = await page.locator("a", { hasText: "Ticket" }).first().getAttribute("href");
  await ctx.close();
  if (t) { const m = await session(null, { width: 400, height: 860 }); await shot(m.page, "11-ticket-mobile", t, 800); await m.ctx.close(); } }

{ const { ctx, page } = await session("driver.yusuf", { width: 400, height: 860 });
  await shot(page, "12-driver-mobile", "/driver", 5000);
  await ctx.close(); }

{ const { ctx, page } = await session("corridor.admin");
  await shot(page, "13-risk-corridors", "/admin/corridors", 7000);
  await ctx.close(); }

{ const { ctx, page } = await session("sunrise.admin");
  await shot(page, "14-console", "/console");
  await shot(page, "15-control-operator", "/control", 7000);
  await ctx.close(); }

{ const { ctx, page } = await session("oluebube");
  await shot(page, "16-audit-log", "/admin/audit");
  await ctx.close(); }

await browser.close();
fs.writeFileSync(`${OUT}/console-errors.txt`, log.join("\n"));
console.log(`done, ${log.length} console messages logged`);
