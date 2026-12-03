/**
 * Load the Hercules-derived reference data (parks, operators, vehicles, drivers, routes, stops)
 * through the same import path the admin UI uses. Idempotent: safe to run against production.
 *
 * Does not seed passenger personal data.
 *
 *   npx tsx --env-file-if-exists=.env src/db/seed-reference.ts
 *
 * Looks for CSVs in REFERENCE_SEED_DIR, then data/seed/ (shipped with the repo), then /workspace/hercules-seed/.
 */
import fs from "node:fs";
import path from "node:path";
import { runImport, parseTabular, type ImportKind } from "@/lib/import";

const CANDIDATES = [
  process.env.REFERENCE_SEED_DIR,
  path.join(process.cwd(), "data/seed"),
  "/workspace/hercules-seed",
].filter(Boolean) as string[];

function seedDir() {
  for (const d of CANDIDATES) if (fs.existsSync(d)) return d;
  throw new Error(`No seed directory found. Looked in: ${CANDIDATES.join(", ")}`);
}

const FILES: { file: string; kind: ImportKind }[] = [
  { file: "operators.csv", kind: "operators" },
  { file: "parks.csv", kind: "parks" },
  { file: "vehicles.csv", kind: "vehicles" },
  { file: "drivers.csv", kind: "drivers" },
  { file: "routes.csv", kind: "routes" },
  { file: "route_stops.csv", kind: "route_stops" },
  { file: "schedules.csv", kind: "schedules" },
];

async function main() {
  const dir = seedDir();
  console.log(`[seed-reference] from ${dir}`);
  const ctxBase = { actorUserId: null, tenantIds: null as string[] | null, dryRun: false, applyRoutesToAllOperators: true };
  const allTemps: { label: string; username: string; password: string }[] = [];
  for (const { file, kind } of FILES) {
    const p = path.join(dir, file);
    if (!fs.existsSync(p)) {
      if (kind === "schedules") { console.log(`[seed-reference] ${file} not present, skipping`); continue; }
      console.warn(`[seed-reference] missing ${file}, skipping`);
      continue;
    }
    const { rows } = await parseTabular(fs.readFileSync(p), file);
    const r = await runImport(kind, rows, ctxBase);
    console.log(`[seed-reference] ${kind}: created=${r.created} updated=${r.updated} skipped=${r.skipped} errors=${r.errors}`);
    for (const e of r.preview.filter((x) => x.action === "error")) console.warn(`  row ${e.row} ${e.key}: ${e.message}`);
    if (r.temps?.length) allTemps.push(...r.temps);
  }
  if (allTemps.length) {
    console.log("[seed-reference] temporary passwords for newly created driver/staff accounts (shown once; they must change them at first sign-in):");
    for (const t of allTemps) console.log(`  ${t.username}  (${t.label})  ${t.password}`);
  }
  console.log("[seed-reference] done");
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
