/**
 * Imports REAL landmarks (police, FRSC, hospitals and every health facility, pharmacies, fuel, motor parks and transport
 * companies, government houses and secretariats, schools, churches, mosques) from the committed OpenStreetMap snapshot.
 *
 *   npm run landmarks:import                 dry run: what would change, nothing written
 *   npm run landmarks:import -- --apply      write (idempotent on the OSM id; safe to re-run on production)
 *   options: --ai (clean-up suggestions from the AI when "facilityClean" is on), --kinds=hospital,health,
 *            --file=path/to/snapshot.json, --keep-fake (do not delete the old simulated landmarks)
 *   npm run hospitals:import -- --apply      the same, health facilities only (hospital, health, pharmacy)
 *
 * Health facilities land in Admin → Landmarks → Review (pending) and only show on alerts once approved. Other kinds show at once
 * as "OpenStreetMap, not yet verified". Nothing calls Overpass: the snapshot is in data/landmarks/osm-corridors.json.
 */
import { importSnapshot, landmarkCounts, readSnapshot, SNAPSHOT_PATH } from "@/lib/landmarkImport";
import { isLandmarkKind, type LandmarkKind } from "@/lib/landmarkKinds";

const argv = process.argv.slice(2);
// `npm run landmarks:import --apply` (without the "--") reaches us as npm_config_apply, so accept both.
const flag = (n: string) => argv.includes(`--${n}`) || process.env[`npm_config_${n.replace(/-/g, "_")}`] === "true";
const opt = (n: string) => argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=") ?? process.env[`npm_config_${n}`];

async function main() {
  const healthOnly = flag("health-only") || process.env.npm_lifecycle_event === "hospitals:import";
  const kinds = (opt("kinds")?.split(",").map((k) => k.trim()).filter(isLandmarkKind) ?? (healthOnly ? ["hospital", "health", "pharmacy"] : [])) as LandmarkKind[];
  const file = opt("file") ?? SNAPSHOT_PATH;
  const snap = readSnapshot(file);
  console.log(`[landmarks] snapshot ${file}: ${snap.count} places along ${snap.corridors.length} corridors (${snap.source})`);
  const apply = flag("apply");
  const s = await importSnapshot({ rows: snap.rows, apply, ai: flag("ai"), kinds, removeFake: !flag("keep-fake"), log: (m) => console.log(`[landmarks] ${m}`) });
  console.log(`[landmarks] ${apply ? "applied" : "dry run (add --apply to write)"}: ${s.total} in scope · ${s.inserted} new (${s.pending} to review, ${s.approved} shown as unverified) · ${s.updated} moved · ${s.unchanged} unchanged · ${s.duplicates} possible duplicates${apply ? ` · ${s.removedFake} simulated landmarks removed` : ""}${s.aiSuggested ? ` · ${s.aiSuggested} AI suggestions` : ""}`);
  console.log(`[landmarks] by kind: ${Object.entries(s.byKind).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  if (apply) {
    const c = await landmarkCounts();
    const t = new Map<string, number>();
    for (const r of c) t.set(`${r.kind}/${r.status}`, (t.get(`${r.kind}/${r.status}`) ?? 0) + r.n);
    console.log(`[landmarks] now in the database: ${[...t].map(([k, n]) => `${k} ${n}`).join(", ")}`);
  }
  process.exit(0);
}
main().catch((e) => { console.error("[landmarks] failed:", e); process.exit(1); });
