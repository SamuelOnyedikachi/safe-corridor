// Screenshots of the AI features (numbered from 85). Run against a server started with AI_PROVIDER=mock and the demo seed:
//   AI_PROVIDER=mock npx next start -p 3456   (after db:seed, db:seed:demo-map, db:seed:demo and ai:backfill)
//   BASE=http://localhost:3456 OUT=/workspace/safecorridor-shots DEMO_ACCOUNT_PASSWORD=… BOARDING_TRIP=<id of SC-DEMO-xxxx boarding> node scripts/shot-ai.mjs
// Password fields are filled but never captured: every screenshot is taken after the login page has gone.
import { chromium } from "playwright";
import fs from "fs";

const BASE = process.env.BASE ?? "http://localhost:3456";
const OUT = process.env.OUT ?? "/workspace/safecorridor-shots";
const PW = process.env.DEMO_ACCOUNT_PASSWORD;
if (!PW) { console.error("Set DEMO_ACCOUNT_PASSWORD (same value the demo seed used)."); process.exit(1); }
const DOMAIN = process.env.DEMO_EMAIL_DOMAIN ?? "collab.name.ng";
const mail = (s) => `${s}.sc@${DOMAIN}`;
const SAMPLES = "public/demo/ai";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox"] });
const log = [];
let n = Number(process.env.START ?? 85), sessions = 0;
const DESK = { width: 1440, height: 900 }, PHONE = { width: 400, height: 860 };

async function session(user, { viewport = DESK, app = null } = {}) {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `10.88.0.${++sessions}` }, viewport, timezoneId: "Africa/Lagos" });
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
  if (await page.locator("input[type=password]:visible").count()) { console.log("skip", name, "(password field on screen)"); return; }
  const file = `${OUT}/${n++}-${name}.png`;
  await page.screenshot({ path: file, fullPage: full });
  console.log("shot", file, page.url());
}
const go = (page, p) => page.goto(BASE + p, { waitUntil: "domcontentloaded" });
const snap = async (page, index, file) => { await page.locator("input[type=file][accept='image/*']").nth(index).setInputFiles(`${SAMPLES}/${file}`); await page.waitForTimeout(2500); };
const ONLY = process.env.ONLY?.split(",");
const step = async (label, fn) => { if (ONLY && !ONLY.includes(label)) return; try { await fn(); } catch (e) { log.push(`[${label}] ${e.message.split("\n")[0]}`); console.log("FAILED", label, e.message.split("\n")[0]); } };

await step("admin-ai", async () => { const { ctx, page } = await session("superadmin");
  await go(page, "/admin/ai"); await shot(page, "ai-settings", { full: true });
  await go(page, "/admin/corridors/suggestions"); await shot(page, "ai-hotspot-suggestions", { wait: 3500 });
  await go(page, "/admin/audit?ask=" + encodeURIComponent("who changed vehicles this week")); await shot(page, "ai-audit-ask");
  await ctx.close(); });

// /my-travels uses the phone (OTP) passenger session. Pass PAX_TOKEN = a session token created for a demo phone (see docs/test-walkthrough.md).
// Duplicates as the operator admin: the super admin reads manifests only during an incident (CisTech read mode), so
// passenger pairs show for the operator.
await step("duplicates", async () => { const { ctx, page } = await session("owner");
  await go(page, "/admin/duplicates"); await shot(page, "ai-duplicates", { full: true });
  await ctx.close(); });

await step("ticket-travel", async () => { const { ctx, page } = await session(null, { viewport: PHONE });
  if (process.env.PAX_TOKEN) await ctx.addCookies([{ name: "sc_pax", value: process.env.PAX_TOKEN, url: BASE }]);
  await go(page, "/my-travels"); await page.waitForTimeout(800);
  await snap(page, 0, "ticket-sample.jpg"); await shot(page, "ai-ticket-snap-my-travels", { full: true });
  await ctx.close(); });

await step("boarding", async () => { const { ctx, page } = await session("clerk");
  await go(page, `/park/trips/${process.env.BOARDING_TRIP}`); await page.waitForTimeout(1000);
  await snap(page, 0, "id-sample.jpg"); await snap(page, 1, "ticket-sample.jpg");
  await page.locator("text=Snap ID").first().scrollIntoViewIfNeeded(); await shot(page, "ai-boarding-id-ticket-snap");
  await ctx.close(); });

await step("console-doc", async () => { const { ctx, page } = await session("owner");
  await go(page, "/console"); await page.waitForTimeout(800);
  const det = page.locator("details", { hasText: "DEMO-101-SC" }).first();
  if (await det.count()) await det.locator("summary").first().click();
  await page.waitForTimeout(400);
  const idx = await page.locator("input[type=file][accept='image/*']").evaluateAll((els) => els.findIndex((e) => e.offsetParent !== null || e.closest("details[open]")));
  await snap(page, Math.max(0, idx), "insurance-sample.jpg");
  await page.locator(".ai-filled").first().scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, "ai-vehicle-doc-expiry");
  await ctx.close(); });

await step("driver-report", async () => { const { ctx, page } = await session("driver1", { viewport: PHONE, app: "driver" });
  await go(page, "/app/driver"); await page.waitForTimeout(1500);
  const ta = page.locator("textarea").first();
  await ta.scrollIntoViewIfNeeded(); await ta.fill("Gunmen don block road after Okene, we don stop for checkpoint, passengers dey fear.");
  await page.getByRole("button", { name: "Send report" }).click(); await page.waitForTimeout(2000);
  await shot(page, "ai-driver-report");
  await ctx.close(); });

await step("passenger-help", async () => { const { ctx, page } = await session("passenger1", { viewport: PHONE, app: "passenger" });
  await go(page, "/app/passenger?tab=help"); await page.waitForTimeout(1000);
  const box = page.locator("form input[type=text], form input:not([type]), form textarea").last();
  await box.fill("Motor don reach where?"); await page.getByRole("button", { name: "Send", exact: true }).click(); await page.waitForTimeout(2000);
  await box.fill("Robbers are attacking the bus"); await page.getByRole("button", { name: "Send", exact: true }).click(); await page.waitForTimeout(2000);
  await shot(page, "ai-passenger-assistant", { full: true });
  await ctx.close(); });

// The slow demo trip (driver3's, Demo Eastern Shuttle) is watched by the central desk.
await step("movement", async () => { const { ctx, page } = await session("central");
  await go(page, "/control"); await page.waitForTimeout(6000);
  await page.locator("button", { hasText: /^Trips/ }).first().click().catch(() => {});
  await page.waitForTimeout(800);
  await page.locator("button, li, div[role=button]", { hasText: "Unusual movement:" }).last().click().catch(() => {});
  await shot(page, "ai-control-movement-eta", { wait: 2000 });
  await ctx.close(); });

await step("control", async () => { const { ctx, page } = await session("control");
  await go(page, "/control/reports"); await shot(page, "ai-field-reports-triage");
  await page.getByRole("button", { name: "Log as incident" }).first().click(); await page.waitForTimeout(2500);
  await go(page, "/control/search?q=" + encodeURIComponent("closed security incidents near Okene")); await shot(page, "ai-control-search");
  await go(page, "/control/reports?all=1");
  const link = page.locator("a[href^='/incidents/']").first();
  if (await link.count()) {
    await link.click(); await page.waitForURL(/\/incidents\//); await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "Draft brief" }).click(); await page.waitForTimeout(2500);
    await page.getByRole("button", { name: "Suggest from description" }).click().catch(() => {}); await page.waitForTimeout(1500);
    await shot(page, "ai-incident-brief", { full: true });
  } else log.push("[control] no incident link after logging the report");
  await ctx.close(); });

await step("finance", async () => { const { ctx, page } = await session("finance");
  await go(page, "/finance"); await page.waitForTimeout(800);
  await page.getByText("Unusual days").first().scrollIntoViewIfNeeded().catch(() => {});
  await page.getByRole("button", { name: /Explain/ }).first().click().catch(() => {}); await page.waitForTimeout(2000);
  await page.getByText("Unusual days").first().scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, "ai-settlement-flags");
  await ctx.close(); });

await browser.close();
fs.writeFileSync(`${OUT}/console-errors-ai.txt`, log.join("\n") + "\n");
console.log(log.length ? `${log.length} console/page messages in console-errors-ai.txt` : "no console errors");
