import { db, schema } from "@/db";
import type { ImportResult } from "@/lib/import/kinds";
import { aiOn } from "./config";
import { matchNames } from "./match";
import { normPlate } from "./local";
import type { AiActor } from "./run";

/**
 * CSV import helper: adds "Did you mean …?" to "Operator/Park not found" errors, and on a dry run flags new parks, operators
 * and vehicles that look like existing ones. Only names of parks and operators (and plates, compared locally) are used.
 * It only annotates the preview; nothing is imported differently.
 */
export async function annotateImport(kind: string, result: ImportResult, actor: AiActor, tenantIds: string[] | null): Promise<ImportResult> {
  if (!(await aiOn("embeddings"))) return result;
  try {
    const missing: { i: number; entity: "park" | "operator"; name: string }[] = [];
    result.preview.forEach((p, i) => {
      const m = /^(Operator|Park) not found: (.+)$/.exec(p.message ?? "");
      if (m) missing.push({ i, entity: m[1] === "Park" ? "park" : "operator", name: m[2]!.trim() });
    });
    for (const entity of ["park", "operator"] as const) {
      const list = missing.filter((x) => x.entity === entity);
      if (!list.length) continue;
      const uniq = [...new Set(list.map((x) => x.name))].slice(0, 50);
      const res = await matchNames(entity, uniq, actor, { limit: 1, min: 0.45 });
      const best = new Map(uniq.map((n, k) => [n, res[k]?.[0]]));
      for (const x of list) {
        const c = best.get(x.name);
        if (c && c.score >= 55) result.preview[x.i]!.message += ` · Did you mean "${c.label}" (${c.score}% match)? Fix the name in the file and run the check again.`;
      }
    }
    if (result.dryRun && (kind === "parks" || kind === "operators")) {
      const entity = kind === "parks" ? "park" : "operator";
      const rows = result.preview.map((p, i) => ({ p, i })).filter((x) => x.p.action === "create").slice(0, 100);
      if (rows.length) {
        const res = await matchNames(entity, rows.map((x) => x.p.key), actor, { limit: 1, min: 0.6 });
        rows.forEach((x, k) => { const c = res[k]?.[0]; if (c && c.score >= 80) x.p.message = `${x.p.message ? `${x.p.message} · ` : ""}Looks like existing "${c.label}" (${c.score}%). Check it is not a duplicate.`; });
      }
    }
    if (result.dryRun && kind === "vehicles") {
      const existing = await db.select({ plate: schema.vehicles.plate, tenantId: schema.vehicles.tenantId }).from(schema.vehicles);
      const scoped = existing.filter((v) => !tenantIds || tenantIds.includes(v.tenantId));
      const byNorm = new Map(scoped.map((v) => [normPlate(v.plate), v.plate]));
      for (const p of result.preview) {
        if (p.action !== "create") continue;
        const hit = byNorm.get(normPlate(p.key));
        if (hit && hit !== p.key) p.message = `${p.message ? `${p.message} · ` : ""}Same plate as existing ${hit} apart from spaces or dashes.`;
      }
    }
  } catch (e) { console.error("[ai] import annotate failed", (e as Error).message); }
  return result;
}
