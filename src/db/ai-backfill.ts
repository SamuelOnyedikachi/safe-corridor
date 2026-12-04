/**
 * Embeds every park, operator, vehicle and route, plus the assistant's site knowledge index (re-embeds only rows whose text changed) and learns the route movement
 * profiles and hotspot suggestions once. Run after switching AI on, or after changing AI_EMBED_MODEL:
 *   npm run ai:backfill            (all)
 *   npm run ai:backfill -- park    (one entity: park | operator | vehicle | route)
 */
import { sql as client } from "@/db";
import { aiProviderName, aiModels, aiOn } from "@/lib/ai/config";
import { EMBED_ENTITIES, syncEmbeddings, hasPgvector, type EmbedEntity } from "@/lib/ai/embeddings";

const only = process.argv.slice(2).filter((a) => (EMBED_ENTITIES as readonly string[]).includes(a)) as EmbedEntity[];
async function main() {
  const p = aiProviderName();
  if (p === "off") { console.error("[ai:backfill] AI_PROVIDER is off (or replicate without REPLICATE_API_TOKEN). Nothing to do."); return 1; }
  console.log(`[ai:backfill] provider ${p}, embed model ${aiModels().embed}, pgvector ${(await hasPgvector()) ? "yes" : "no (real[] + in-app cosine)"}`);
  if (!(await aiOn("embeddings"))) { console.error("[ai:backfill] the embeddings feature is switched off in Admin → AI assistance. Switch it on first."); return 1; }
  let total = 0;
  for (const e of only.length ? only : EMBED_ENTITIES) {
    for (;;) {
      const r = await syncEmbeddings([e], 500);
      total += r.written;
      console.log(`[ai:backfill] ${e}: ${r.written} written, ${r.skipped} unchanged${r.failed ? " (FAILED, see log)" : ""}`);
      if (r.failed) return 1;
      if (r.written < 500) break;
    }
  }
  if (!only.length) {
    const { syncKnowledge } = await import("@/lib/ai/knowledge/embed");
    const k = await syncKnowledge();
    total += k;
    console.log(`[ai:backfill] assistant knowledge index: ${k} entr${k === 1 ? "y" : "ies"} embedded`);
  }
  const { learnRouteProfiles } = await import("@/lib/ai/movement");
  console.log(`[ai:backfill] route profiles learned for ${await learnRouteProfiles()} route(s)`);
  const { refreshHotspots } = await import("@/lib/ai/hotspots");
  console.log(`[ai:backfill] hotspot suggestions open: ${await refreshHotspots()}`);
  console.log(`[ai:backfill] done, ${total} embedding(s) written`);
  return 0;
}
main().then(async (code) => { await client.end({ timeout: 5 }); process.exit(code); }).catch(async (e) => { console.error(e); await client.end({ timeout: 5 }); process.exit(1); });
