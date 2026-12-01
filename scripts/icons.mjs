import { chromium } from "playwright";
import fs from "fs";
const svg = fs.readFileSync("public/icons/icon.svg", "utf8");
const b = await chromium.launch({ channel: "chrome" });
for (const s of [192, 512]) {
  const p = await b.newPage({ viewport: { width: s, height: s } });
  await p.setContent(`<html><body style="margin:0;background:#0B1426">${svg.replace("<svg ", `<svg width="${s}" height="${s}" `)}</body></html>`);
  await p.screenshot({ path: `public/icons/icon-${s}.png` });
}
await b.close();
