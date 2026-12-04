// Generates the per-app PWA icons (public/icons/apps/<slug>-{192,512}.png + .svg). Run: node scripts/app-icons.mjs
import sharp from "sharp";
import { writeFileSync } from "fs";
const APPS = { driver: ["#1FA45B", "D"], agent: ["#3B82F6", "B"], passenger: ["#F5B841", "P"], agency: ["#E5484D", "A"], park: ["#8B5CF6", "M"] };
for (const [slug, [color, letter]] of Object.entries(APPS)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="0" fill="#0B1426"/><path d="M96 384 C 192 288, 208 192, 416 128" stroke="#22314D" stroke-width="96" fill="none" stroke-linecap="round"/><path d="M96 384 C 192 288, 208 192, 416 128" stroke="${color}" stroke-width="36" fill="none" stroke-linecap="round"/><circle cx="380" cy="380" r="96" fill="${color}"/><text x="380" y="414" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="100" text-anchor="middle" fill="#0B1426">${letter}</text></svg>`;
  writeFileSync(`public/icons/apps/${slug}.svg`, svg);
  for (const s of [192, 512]) await sharp(Buffer.from(svg)).resize(s, s).png().toFile(`public/icons/apps/${slug}-${s}.png`);
}
console.log("ok");
