/** Embeds the knowledge index (pgvector when present, else the real[] column) and mixes similarity into retrieval. */
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getProvider } from "../provider";
import { runAi, type AiActor } from "../run";
import { cosine } from "../local";
import { hasPgvector, embedQueries } from "../embeddings";
import { KNOWLEDGE, rankKnowledge, type KEntry, type KHit } from ".";

const SYSTEM: AiActor = { kind: "system", key: "system" };
/** Stable uuid per entry id, so ai_embeddings (entity, entity_id) works for knowledge rows. */
export const kid = (id: string) => { const h = createHash("sha256").update(`knowledge:${id}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const textOf = (e: KEntry) => [e.title, e.page, e.text, ...(e.keywords ?? []), ...(e.fields ?? []).map((f) => f.label), ...(e.steps ?? [])].join(". ").slice(0, 900);
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

let syncing: Promise<number> | null = null;
/** Writes missing or changed knowledge vectors. Safe to call often (runs once at a time, no-op when nothing changed). */
export function syncKnowledge(): Promise<number> {
  syncing ??= (async () => {
    try {
      const p = await getProvider(); if (!p) return 0;
      const model = p.model("embed");
      const have = new Map((await db.execute<{ id: string; h: string; m: string }>(sql`select entity_id::text as id, text_hash as h, model as m from ai_embeddings where entity = 'knowledge'`)).map((r) => [r.id, `${r.m}|${r.h}`]));
      const stale = KNOWLEDGE.map((e) => ({ id: kid(e.id), text: textOf(e) })).map((x) => ({ ...x, h: hash(x.text) })).filter((x) => have.get(x.id) !== `${model}|${x.h}`);
      const vector = await hasPgvector();
      let n = 0;
      for (let i = 0; i < stale.length; i += 32) {
        const b = stale.slice(i, i + 32);
        const out = await runAi("embeddings", SYSTEM, b.reduce((a, x) => a + x.text.length, 0), (pr) => pr.embed(b.map((x) => x.text)));
        if (!out.ok || out.value.length !== b.length) break;
        for (let k = 0; k < b.length; k++) {
          const vec = out.value[k]!;
          await db.execute(sql`insert into ai_embeddings (entity, entity_id, tenant_id, model, dim, text_hash, vec, updated_at)
            values ('knowledge', ${b[k]!.id}::uuid, null, ${model}, ${vec.length}, ${b[k]!.h}, ${`{${vec.join(",")}}`}::real[], now())
            on conflict (entity, entity_id) do update set model = excluded.model, dim = excluded.dim, text_hash = excluded.text_hash, vec = excluded.vec, updated_at = now()`);
          if (vector) await db.execute(sql`update ai_embeddings set emb = ${`[${vec.join(",")}]`}::vector where entity = 'knowledge' and entity_id = ${b[k]!.id}::uuid`).catch(() => null);
          n++;
        }
      }
      const live = new Set(KNOWLEDGE.map((e) => kid(e.id)));
      const gone = [...have.keys()].filter((id) => !live.has(id));
      if (gone.length) await db.execute(sql`delete from ai_embeddings where entity = 'knowledge' and entity_id in (${sql.join(gone.map((g) => sql`${g}::uuid`), sql`, `)})`);
      return n;
    } catch (e) { console.error("[ai] knowledge sync failed", (e as Error).message); return 0; } finally { setTimeout(() => { syncing = null; }, 60_000); }
  })();
  return syncing;
}

/** Retrieval over the entries this account may see: lexical ranking, re-ranked by embedding similarity when available. */
export async function retrieveKnowledge(q: string, entries: KEntry[], actor: AiActor, limit = 4): Promise<KHit[]> {
  const lex = rankKnowledge(q, entries, 12);
  const emb = await embedQueries([q], actor).catch(() => null);
  if (!emb) return lex.slice(0, limit);
  void syncKnowledge();
  const ids = entries.map((e) => kid(e.id));
  if (!ids.length) return [];
  const vec = emb.vecs[0]!;
  let sims: { id: string; score: number }[] = [];
  const idList = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
  if (await hasPgvector()) {
    sims = await db.execute<{ id: string; score: number }>(sql`select entity_id::text as id, 1 - (emb <=> ${`[${vec.join(",")}]`}::vector) as score from ai_embeddings
      where entity = 'knowledge' and model = ${emb.model} and emb is not null and dim = ${vec.length} and entity_id in (${idList}) order by emb <=> ${`[${vec.join(",")}]`}::vector limit 12`).then((r) => [...r]).catch(() => []);
  }
  if (!sims.length) {
    const rows = await db.execute<{ id: string; vec: number[] }>(sql`select entity_id::text as id, vec from ai_embeddings where entity = 'knowledge' and model = ${emb.model} and entity_id in (${idList})`);
    sims = rows.map((r) => ({ id: r.id, score: cosine(vec, (r.vec as unknown as number[]).map(Number)) })).sort((a, b) => b.score - a.score).slice(0, 12);
  }
  const byKid = new Map(entries.map((e) => [kid(e.id), e]));
  const merged = new Map<string, KHit>(lex.map((h) => [h.e.id, { ...h }]));
  const top = lex[0]?.score || 1;
  for (const s of sims) {
    const e = byKid.get(s.id); if (!e || s.score < 0.2) continue;
    const h = merged.get(e.id);
    const add = s.score * top * 0.8;
    if (h) h.score += add; else merged.set(e.id, { e, score: add, href: e.anchor ? `${e.route}#${e.anchor}` : e.route });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
