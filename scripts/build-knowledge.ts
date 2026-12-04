/** Regenerates src/lib/ai/knowledge/site-index.json (the assistant's site map). `npm run ai:knowledge` */
import fs from "node:fs";
import { buildKnowledge } from "../src/lib/ai/knowledge/scan";

const k = buildKnowledge();
fs.writeFileSync("src/lib/ai/knowledge/site-index.json", JSON.stringify(k, null, 1) + "\n");
console.log(`knowledge: ${k.entries.length} entries (${k.entries.filter((e) => e.kind === "guide").length} guide)`);
