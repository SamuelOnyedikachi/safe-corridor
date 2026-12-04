import { sql, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { embedQueries, nearest } from "./embeddings";
import { nameSimilarity } from "./local";
import { aiOn } from "./config";
import type { AiActor } from "./run";

export type MatchCandidate = { id: string; name: string; label: string; score: number; lexical: number; semantic: number | null };
type Row = { id: string; name: string; label: string; tenantId: string | null };

async function rowsFor(entity: "park" | "operator", tenantIds?: string[] | null): Promise<Row[]> {
  if (entity === "park") {
    const rows = await db.select({ id: schema.parks.id, name: schema.parks.name, state: schema.parks.state, tenantId: schema.parks.tenantId }).from(schema.parks).where(eq(schema.parks.active, true));
    return rows.filter((r) => !tenantIds || !r.tenantId || tenantIds.includes(r.tenantId)).map((r) => ({ id: r.id, name: r.name, label: r.state ? `${r.name} (${r.state})` : r.name, tenantId: r.tenantId }));
  }
  const rows = await db.select({ id: schema.tenants.id, name: schema.tenants.name, state: schema.tenants.state }).from(schema.tenants).where(sql`${schema.tenants.type} in ('company','park','fleet') and ${schema.tenants.status} = 'active'`);
  return rows.filter((r) => !tenantIds || tenantIds.includes(r.id)).map((r) => ({ id: r.id, name: r.name, label: r.name, tenantId: r.id }));
}

/**
 * Fuzzy match of free-text names (from a ticket, a CSV or a search) to known parks or operators.
 * Score = lexical similarity (local character vectors, always) blended with semantic similarity (provider embeddings, when on
 * and backfilled). Returns the top candidates per query with scores 0–100.
 */
export async function matchNames(entity: "park" | "operator", queries: (string | null | undefined)[], actor: AiActor, opts: { tenantIds?: string[] | null; limit?: number; min?: number } = {}): Promise<MatchCandidate[][]> {
  const limit = opts.limit ?? 3, min = opts.min ?? 0.35;
  const rows = await rowsFor(entity, opts.tenantIds);
  const qs = queries.map((q) => (q ?? "").trim());
  let sem: Map<string, number>[] = qs.map(() => new Map());
  if (rows.length && qs.some(Boolean) && (await aiOn("embeddings"))) {
    const e = await embedQueries(qs, actor);
    if (e) {
      sem = await Promise.all(e.vecs.map(async (v, i) => qs[i] ? new Map((await nearest(entity, v, e.model, { tenantIds: opts.tenantIds ?? null, limit: 10 })).map((n) => [n.id, n.score])) : new Map<string, number>()));
    }
  }
  return qs.map((q, i) => {
    if (!q) return [];
    return rows.map((r) => {
      const lexical = Math.max(nameSimilarity(q, r.name), nameSimilarity(q, r.label));
      const s = sem[i]!.get(r.id);
      const semantic = s == null ? null : Math.max(0, Math.min(1, s));
      const score = semantic == null ? lexical : Math.max(lexical, 0.6 * lexical + 0.4 * semantic);
      return { id: r.id, name: r.name, label: r.label, score: Math.round(score * 100), lexical: Math.round(lexical * 100), semantic: semantic == null ? null : Math.round(semantic * 100) };
    }).filter((c) => c.score >= min * 100).sort((a, b) => b.score - a.score).slice(0, limit);
  });
}
