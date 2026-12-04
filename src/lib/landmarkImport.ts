import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import { getSettings } from "./settings";
import { aiSuggestions, looksDuplicate, ruleSuggestion, type FacilityInput } from "./facilities";
import { REVIEW_FIRST_KINDS, isLandmarkKind, type LandmarkKind } from "./landmarkKinds";

/**
 * Real landmarks from OpenStreetMap along the corridors, imported from the committed snapshot
 * (data/landmarks/osm-corridors.json, built by scripts/build-landmarks.py) so production never depends on Overpass.
 *
 * Idempotent on the OSM id: a re-run updates the position, tags and highway distance of rows it imported before, and never
 * touches an admin's edits (name, phone, level, verified, review decision). Rejected rows stay rejected.
 * Health facilities (hospitals, health centres, pharmacies) go to the review queue (pending); the other kinds are shown at once
 * as "OpenStreetMap, not yet verified" and can be edited, hidden or rejected by an admin. Clean-up suggestions (rules, and the AI
 * when "facilityClean" is on) are stored beside the row and never applied without an admin.
 */
export const SNAPSHOT_PATH = path.join(process.cwd(), "data/landmarks/osm-corridors.json");
export const OSM_SOURCE = "OpenStreetMap contributors (ODbL 1.0)";

export interface SnapshotRow { osm: string; kind: string; name: string; lat: number; lon: number; state: string | null; lga: string | null; hwyM: number; hwy: string; tags: Record<string, string> }
export interface Snapshot { source: string; extract?: string; corridors: string[]; count: number; byKind: Record<string, number>; rows: SnapshotRow[] }

export function readSnapshot(file = SNAPSHOT_PATH): Snapshot {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Snapshot;
}

const GENERIC: Record<string, string> = { hospital: "Hospital", health: "Health centre", police: "Police station", frsc: "FRSC office", fuel: "Fuel station", pharmacy: "Pharmacy" };

export interface ImportSummary { total: number; inserted: number; updated: number; unchanged: number; pending: number; approved: number; duplicates: number; aiSuggested: number; removedFake: number; byKind: Record<string, number>; dryRun: boolean }

export async function importSnapshot(opts: { rows?: SnapshotRow[]; apply: boolean; ai?: boolean; kinds?: LandmarkKind[]; by?: string | null; removeFake?: boolean; log?: (s: string) => void } ): Promise<ImportSummary> {
  const log = opts.log ?? (() => {});
  // Hospitals and health facilities: only those within the platform's highway buffer (Platform settings, 3–5 km by default 5).
  const { hospitalBufferKm } = await getSettings();
  const healthMaxM = hospitalBufferKm * 1000;
  const all = (opts.rows ?? readSnapshot().rows).filter((r) => isLandmarkKind(r.kind) && (!opts.kinds?.length || opts.kinds.includes(r.kind as LandmarkKind))
    && !((r.kind === "hospital" || r.kind === "health") && r.hwyM > healthMaxM));
  const s: ImportSummary = { total: all.length, inserted: 0, updated: 0, unchanged: 0, pending: 0, approved: 0, duplicates: 0, aiSuggested: 0, removedFake: 0, byKind: {}, dryRun: !opts.apply };
  for (const r of all) s.byKind[r.kind] = (s.byKind[r.kind] ?? 0) + 1;

  const existing = new Map<string, { id: string; lat: number; lon: number; reviewStatus: string }>();
  for (let i = 0; i < all.length; i += 1000) {
    const ids = all.slice(i, i + 1000).map((r) => r.osm);
    for (const e of await db.select({ id: schema.landmarks.id, osmId: schema.landmarks.osmId, lat: schema.landmarks.lat, lon: schema.landmarks.lon, reviewStatus: schema.landmarks.reviewStatus }).from(schema.landmarks).where(inArray(schema.landmarks.osmId, ids)))
      existing.set(e.osmId!, e);
  }

  // Duplicates inside the snapshot (an OSM node and a way for the same hospital, say): the later one points at the first.
  const dupOf = new Map<string, string>();
  const byCell = new Map<string, SnapshotRow[]>();
  for (const r of all) {
    const key = `${r.kind}:${Math.floor(r.lat * 200)}:${Math.floor(r.lon * 200)}`;
    const near = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => byCell.get(`${r.kind}:${Math.floor(r.lat * 200) + dy}:${Math.floor(r.lon * 200) + dx}`) ?? []));
    const hit = near.find((o) => looksDuplicate({ kind: o.kind, name: o.name, at: [o.lon, o.lat] }, { kind: r.kind, name: r.name, at: [r.lon, r.lat] }));
    if (hit) dupOf.set(r.osm, hit.osm);
    byCell.set(key, [...(byCell.get(key) ?? []), r]);
  }
  s.duplicates = dupOf.size;

  // AI suggestions only for new health rows (each batch of 25 is one call; failures fall back to the rules).
  const ai = new Map<string, Awaited<ReturnType<typeof aiSuggestions>> extends Map<number, infer V> ? V : never>();
  if (opts.ai && opts.apply) {
    const todo = all.filter((r) => !existing.has(r.osm) && REVIEW_FIRST_KINDS.includes(r.kind as LandmarkKind) && r.name);
    for (let i = 0; i < todo.length; i += 25) {
      const batch: FacilityInput[] = todo.slice(i, i + 25).map((r, k) => ({ i: i + k, kind: r.kind, name: r.name, tags: r.tags, at: [r.lon, r.lat] }));
      const got = await aiSuggestions(batch, { key: "landmarks-import", userId: opts.by ?? null });
      for (const [n, sug] of got) ai.set(todo[n].osm, sug);
      log(`AI suggestions ${Math.min(i + 25, todo.length)}/${todo.length}`);
    }
    s.aiSuggested = ai.size;
  }

  const now = new Date();
  const fresh: (typeof schema.landmarks.$inferInsert)[] = [];
  for (const r of all) {
    const reviewFirst = REVIEW_FIRST_KINDS.includes(r.kind as LandmarkKind);
    const sug = ai.get(r.osm) ?? ruleSuggestion({ i: 0, kind: r.kind, name: r.name, tags: r.tags, at: [r.lon, r.lat] });
    const e = existing.get(r.osm);
    if (e) {
      const moved = Math.abs(e.lat - r.lat) > 1e-6 || Math.abs(e.lon - r.lon) > 1e-6;
      if (!moved) { s.unchanged++; continue; }
      s.updated++;
      if (opts.apply) await db.update(schema.landmarks).set({ lat: r.lat, lon: r.lon, tags: r.tags, originalName: r.name || null, highwayDistanceM: r.hwyM, highwayName: r.hwy, updatedAt: now }).where(eq(schema.landmarks.id, e.id));
      continue;
    }
    const dup = dupOf.has(r.osm);
    const status = reviewFirst || dup ? "pending" : "approved";
    if (status === "pending") s.pending++; else s.approved++;
    const phone = sug.phones[0] ?? null;
    fresh.push({
      kind: r.kind, name: (reviewFirst ? r.name : sug.name) || `${GENERIC[r.kind] ?? "Place"} (no name on the map)`, lat: r.lat, lon: r.lon, state: r.state, lga: r.lga,
      phone: reviewFirst ? null : phone, source: OSM_SOURCE, osmId: r.osm, originalName: r.name || null, tags: r.tags, level: reviewFirst ? null : sug.level || null,
      suggestion: { ...sug, duplicateOf: dup ? dupOf.get(r.osm)! : null }, highwayDistanceM: r.hwyM, highwayName: r.hwy,
      reviewStatus: status, verified: false, active: true, isDemo: false, notes: dup ? "Possible duplicate of another OpenStreetMap entry nearby." : null, createdBy: opts.by ?? null,
    });
  }
  s.inserted = fresh.length;
  if (opts.apply) {
    for (let i = 0; i < fresh.length; i += 500) await db.insert(schema.landmarks).values(fresh.slice(i, i + 500)).onConflictDoNothing();
    // Link in-snapshot duplicates to the row they repeat (by OSM id → landmark id).
    const pairs = [...dupOf.entries()];
    for (let i = 0; i < pairs.length; i += 500) {
      const chunk = pairs.slice(i, i + 500);
      const ids = new Map((await db.select({ id: schema.landmarks.id, osm: schema.landmarks.osmId }).from(schema.landmarks).where(inArray(schema.landmarks.osmId, chunk.flatMap(([a, b]) => [a, b])))).map((x) => [x.osm!, x.id]));
      for (const [a, b] of chunk) if (ids.get(a) && ids.get(b)) await db.update(schema.landmarks).set({ duplicateOf: ids.get(b)! }).where(and(eq(schema.landmarks.id, ids.get(a)!), eq(schema.landmarks.reviewStatus, "pending")));
    }
    if (opts.removeFake !== false) s.removedFake = await removeFakeLandmarks();
    await audit(opts.by ?? null, "landmark_osm_import", "landmark", null, `${s.inserted} new (${s.pending} to review), ${s.updated} moved, ${s.unchanged} unchanged, ${s.removedFake} simulated removed${s.aiSuggested ? `, ${s.aiSuggested} AI suggestions` : ""}`, null);
  }
  return s;
}

/** The invented "Police post, Lokoja"-style rows the old simulation seeded (is_demo). Real rows are never touched. */
export async function removeFakeLandmarks() {
  const r = await db.delete(schema.landmarks).where(and(eq(schema.landmarks.isDemo, true), sql`${schema.landmarks.osmId} is null`)).returning({ id: schema.landmarks.id });
  return r.length;
}

export async function landmarkCounts() {
  return db.select({ kind: schema.landmarks.kind, status: schema.landmarks.reviewStatus, osm: sql<boolean>`${schema.landmarks.osmId} is not null`, n: sql<number>`count(*)::int` })
    .from(schema.landmarks).where(isNotNull(schema.landmarks.kind)).groupBy(schema.landmarks.kind, schema.landmarks.reviewStatus, sql`${schema.landmarks.osmId} is not null`);
}
