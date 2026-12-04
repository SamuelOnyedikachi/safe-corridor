import { createHash } from "crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getProvider } from "./provider";
import { runAi, type AiActor } from "./run";
import { cosine } from "./local";
import { maskPii } from "./mask";

/**
 * Embeddings for parks, operators, vehicles and routes. People (passengers, drivers) are never embedded by a provider:
 * their duplicate checks run on local character vectors (see duplicates.ts).
 * Rows are written by the worker (within ~2 minutes of a change), after imports, and by `npm run ai:backfill`.
 */
export const EMBED_ENTITIES = ["park", "operator", "vehicle", "route"] as const;
export type EmbedEntity = (typeof EMBED_ENTITIES)[number];

const SYSTEM: AiActor = { kind: "system", key: "system" };
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

let pgv: { at: number; p: Promise<boolean> } | null = null;
/** pgvector installed and the emb column present (migration 0008 adds it only when the extension is available). */
export function hasPgvector(): Promise<boolean> {
  if (process.env.DISABLE_PGVECTOR === "1") return Promise.resolve(false);
  if (!pgv || Date.now() - pgv.at > 600_000) {
    const p = db.execute<{ ok: boolean }>(sql`select exists(select 1 from pg_extension where extname = 'vector')
      and exists(select 1 from information_schema.columns where table_name = 'ai_embeddings' and column_name = 'emb') as ok`)
      .then((r) => !!r[0]?.ok).catch(() => false);
    pgv = { at: Date.now(), p };
  }
  return pgv.p;
}
export function resetPgvectorCache() { pgv = null; }

export async function entityTexts(entity: EmbedEntity): Promise<{ id: string; tenantId: string | null; text: string }[]> {
  if (entity === "park") {
    const rows = await db.select().from(schema.parks).where(eq(schema.parks.active, true));
    return rows.map((p) => ({ id: p.id, tenantId: p.tenantId, text: `${p.name}, motor park in ${[p.lga, p.state].filter(Boolean).join(", ") || "Nigeria"}` }));
  }
  if (entity === "operator") {
    const rows = await db.select().from(schema.tenants).where(sql`${schema.tenants.type} in ('company','park','fleet')`);
    return rows.map((t) => ({ id: t.id, tenantId: t.id, text: `${t.name}, road transport ${t.type === "park" ? "park authority" : "operator"}${t.state ? ` in ${t.state}` : ""}` }));
  }
  if (entity === "vehicle") {
    const rows = await db.select().from(schema.vehicles).where(eq(schema.vehicles.active, true));
    return rows.map((v) => ({ id: v.id, tenantId: v.tenantId, text: `${v.plate} ${[v.color, v.model, v.kind].filter(Boolean).join(" ")}` }));
  }
  const rows = await db.select().from(schema.routes).where(eq(schema.routes.active, true));
  return rows.map((r) => ({ id: r.id, tenantId: r.tenantId, text: `${r.origin} to ${r.destination} (${r.name})` }));
}

/** Embeds missing or changed rows. Returns how many were written. Never throws (AI down → 0). */
export async function syncEmbeddings(entities: readonly EmbedEntity[] = EMBED_ENTITIES, max = 400): Promise<{ written: number; skipped: number; failed: boolean }> {
  const p = await getProvider();
  if (!p) return { written: 0, skipped: 0, failed: false };
  const model = p.model("embed");
  const vector = await hasPgvector();
  let written = 0, skipped = 0, failed = false;
  for (const entity of entities) {
    const rows = await entityTexts(entity);
    const have = rows.length ? await db.select({ id: schema.aiEmbeddings.entityId, h: schema.aiEmbeddings.textHash, m: schema.aiEmbeddings.model })
      .from(schema.aiEmbeddings).where(eq(schema.aiEmbeddings.entity, entity)) : [];
    const known = new Map(have.map((h) => [h.id, `${h.m}|${h.h}`]));
    const stale = rows.map((r) => ({ ...r, text: maskPii(r.text), hash: sha(r.text) })).filter((r) => known.get(r.id) !== `${model}|${r.hash}`);
    skipped += rows.length - stale.length;
    for (let i = 0; i < stale.length && written < max; i += 32) {
      const batch = stale.slice(i, i + 32);
      const chars = batch.reduce((a, b) => a + b.text.length, 0);
      let out = await runAi("embeddings", SYSTEM, chars, (prov) => prov.embed(batch.map((b) => b.text)));
      // A cold model start can time out the first call, and new Replicate accounts are rate limited: pause and retry the batch.
      for (let tries = 0; !out.ok && out.code !== "off" && out.code !== "disabled" && tries < 3; tries++) {
        await new Promise((r) => setTimeout(r, 15_000));
        out = await runAi("embeddings", SYSTEM, chars, (prov) => prov.embed(batch.map((b) => b.text)));
      }
      if (!out.ok || out.value.length !== batch.length) { failed = true; break; }
      for (let k = 0; k < batch.length; k++) {
        const b = batch[k]!, vec = out.value[k]!;
        const lit = `[${vec.join(",")}]`;
        await db.execute(sql`insert into ai_embeddings (entity, entity_id, tenant_id, model, dim, text_hash, vec, updated_at)
          values (${entity}, ${b.id}::uuid, ${b.tenantId}::uuid, ${model}, ${vec.length}, ${b.hash}, ${`{${vec.join(",")}}`}::real[], now())
          on conflict (entity, entity_id) do update set tenant_id = excluded.tenant_id, model = excluded.model, dim = excluded.dim, text_hash = excluded.text_hash, vec = excluded.vec, updated_at = now()`);
        if (vector) await db.execute(sql`update ai_embeddings set emb = ${lit}::vector where entity = ${entity} and entity_id = ${b.id}::uuid`).catch(() => null);
        written++;
      }
    }
    // Rows whose entity is gone or inactive.
    const live = new Set(rows.map((r) => r.id));
    const gone = have.filter((h) => !live.has(h.id)).map((h) => h.id);
    if (gone.length) await db.delete(schema.aiEmbeddings).where(and(eq(schema.aiEmbeddings.entity, entity), inArray(schema.aiEmbeddings.entityId, gone)));
  }
  return { written, skipped, failed };
}

/** Embeds query strings (masked) for matching. Null when AI is off or fails. */
export async function embedQueries(texts: string[], actor: AiActor): Promise<{ vecs: number[][]; model: string } | null> {
  const clean = texts.map((t) => maskPii(t).slice(0, 300));
  if (!clean.some(Boolean)) return null;
  const out = await runAi("embeddings", actor, clean.join("").length, (p) => p.embed(clean.map((c) => c || "-")));
  if (!out.ok) return null;
  return { vecs: out.value, model: out.model };
}

/** Nearest stored rows by cosine similarity (pgvector when available, else computed here). */
export async function nearest(entity: EmbedEntity, vec: number[], model: string, opts: { tenantIds?: string[] | null; limit?: number; ids?: string[] } = {}): Promise<{ id: string; score: number }[]> {
  const limit = opts.limit ?? 5;
  const tenantCond = opts.tenantIds ? (opts.tenantIds.length ? sql`and (tenant_id is null or tenant_id in (${sql.join(opts.tenantIds.map((t) => sql`${t}::uuid`), sql`, `)}))` : sql`and false`) : sql``;
  const idCond = opts.ids ? (opts.ids.length ? sql`and entity_id in (${sql.join(opts.ids.map((t) => sql`${t}::uuid`), sql`, `)})` : sql`and false`) : sql``;
  if (await hasPgvector()) {
    try {
      const rows = await db.execute<{ id: string; score: number }>(sql`select entity_id as id, 1 - (emb <=> ${`[${vec.join(",")}]`}::vector) as score from ai_embeddings
        where entity = ${entity} and model = ${model} and emb is not null and dim = ${vec.length} ${tenantCond} ${idCond} order by emb <=> ${`[${vec.join(",")}]`}::vector limit ${limit}`);
      return rows.map((r) => ({ id: r.id, score: Number(r.score) }));
    } catch { /* fall through to the array path */ }
  }
  const rows = await db.execute<{ id: string; vec: number[] }>(sql`select entity_id as id, vec from ai_embeddings where entity = ${entity} and model = ${model} ${tenantCond} ${idCond}`);
  return rows.map((r) => ({ id: r.id, score: cosine(vec, (r.vec as unknown as number[]).map(Number)) })).sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function embeddingStats() {
  const rows = await db.execute<{ entity: string; model: string; n: number; dim: number }>(sql`select entity, model, count(*)::int as n, max(dim)::int as dim from ai_embeddings group by entity, model order by entity`);
  return { rows: [...rows], pgvector: await hasPgvector() };
}
