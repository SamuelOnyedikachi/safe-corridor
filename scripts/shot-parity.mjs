// New screens for the parity phase. Usage:
//   BASE=http://localhost:3456 OUT=/workspace/safecorridor-shots node scripts/shot-parity.mjs
import { chromium } from "playwright";
import fs from "fs";
import path from "path";

if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) {
      let v = m[2].trim();
      const hash = v.indexOf(" #");
      if (hash >= 0) v = v.slice(0, hash).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  }
}

const BASE = process.env.BASE ?? "http://localhost:3456";
const OUT = process.env.OUT ?? "/workspace/safecorridor-shots";
const PW = process.env.DEMO_ACCOUNT_PASSWORD || process.env.DEMO_PASSWORD;
if (!PW) { console.error("Set DEMO_ACCOUNT_PASSWORD (or DEMO_PASSWORD for map-simulation accounts). Passwords are not stored in the repo."); process.exit(2); }

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox"],
});
const log = [];

async function session(user, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, geolocation: { latitude: 9.45, longitude: 7.36 }, permissions: ["geolocation"], timezoneId: "Africa/Lagos" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.push(`[${user ?? "public"}] pageerror ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") log.push(`[${user ?? "public"}] console ${m.text().slice(0, 200)}`); });
  if (user) {
    await page.goto(BASE + "/login");
    await page.fill("#u", user);
    await page.fill("#p", user === "oluebube" ? (process.env.SUPER_ADMIN_PASSWORD || (() => { throw new Error("Set SUPER_ADMIN_PASSWORD"); })()) : PW);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("button[type=submit], form button")]);
  }
  return { ctx, page };
}
async function shot(page, name, pathName, waitMs = 1500) {
  if (pathName) await page.goto(BASE + pathName, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(waitMs);
  const dest = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: dest, fullPage: false });
  console.log("shot", name, page.url());
}

{ const { ctx, page } = await session("oluebube");
  await shot(page, "45-dashboard", "/dashboard", 2000);
  await shot(page, "46-motor-parks", "/admin/parks", 2000);
  await shot(page, "47-import", "/admin/import", 1500);
  await shot(page, "48-passengers", "/passengers", 1500);
  await shot(page, "49-reports", "/reports", 2000);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, "50-reports-compliance.png") });
  console.log("shot 50-reports-compliance", page.url());
  await ctx.close(); }

{ const { ctx, page } = await session("central.desk");
  await shot(page, "51-control-parks", "/control", 7000);
  await page.click("text=Trips").catch(() => {});
  await page.locator("aside button").first().click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "52-control-trip-compose.png") });
  console.log("shot 52-control-trip-compose", page.url());
  await ctx.close(); }

{ const { ctx, page } = await session(null);
  await shot(page, "53-my-travels", "/my-travels", 1200);
  await ctx.close(); }

{ const { ctx, page } = await session("driver.yusuf", { width: 400, height: 860 });
  await shot(page, "54-driver-inbox", "/driver", 4000);
  await ctx.close(); }

{ const { ctx, page } = await session("sunrise.admin");
  await shot(page, "55-console-compliance", "/console", 2000);
  await ctx.close(); }

await browser.close();
fs.appendFileSync(`${OUT}/console-errors-parity.txt`, log.join("\n") + "\n");
console.log(`done, ${log.length} console messages logged`);
