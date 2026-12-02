// Signs in and opens pages, reporting HTTP errors and browser errors. Usage: BASE=http://localhost:3911 USER=oluebube PASS=... PATHS="/a,/b" node scripts/smoke.mjs
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:3000";
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(`pageerror ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !/tiles|style|Failed to load resource.*(png|pbf|json)|maplibre|WebGL/i.test(m.text())) errs.push(`console ${m.text().slice(0, 200)}`); });
if (process.env.USER_NAME) {
  await page.goto(BASE + "/login");
  await page.fill("#u", process.env.USER_NAME); await page.fill("#p", process.env.PASS);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }), page.click("form button")]);
}
let bad = 0;
for (const p of (process.env.PATHS ?? "/").split(",")) {
  errs.length = 0;
  const r = await page.goto(BASE + p, { waitUntil: "load" }).catch((e) => ({ status: () => 0, e }));
  await page.waitForTimeout(600);
  const txt = await page.locator("body").innerText().catch(() => "");
  const broken = r.status() >= 400 || /Application error|Internal Server Error|Unhandled Runtime Error/.test(txt);
  if (broken || errs.length) bad++;
  console.log(`${broken ? "FAIL" : "ok  "} ${r.status()} ${p} -> ${new URL(page.url()).pathname}${errs.length ? "\n     " + errs.join("\n     ") : ""}`);
}
await browser.close();
process.exit(bad ? 1 : 0);
