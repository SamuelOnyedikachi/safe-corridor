import { and, eq, gt, isNotNull, notInArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { haversineM, pointInPolygon, type LngLat } from "@/lib/geo";
import { nearestTown } from "@/lib/towns";
import { lagosHour } from "@/lib/rules";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { getAiSettings } from "./config";

/**
 * Hotspot suggestions (statistical, no LLM): past incidents (false alarms excluded) are binned on a grid, neighbouring busy cells
 * are joined into clusters, and clusters with enough incidents that are not already inside an active risk corridor become
 * suggestions with a polygon, a severity and, when most incidents happened at night, night-only hours. Admins approve or dismiss.
 */
const NIGHT = (h: number) => h >= 19 || h < 6;

export type Pt = { lat: number; lon: number; at: Date; trigger: string };
export type Cluster = { pts: Pt[]; center: LngLat; radiusKm: number; nightShare: number; triggers: Record<string, number> };

export function clusterIncidents(pts: Pt[], cellKm: number, minIncidents: number): Cluster[] {
  const dLat = cellKm / 111;
  const key = (p: Pt) => { const dLon = cellKm / (111 * Math.cos((p.lat * Math.PI) / 180)); return `${Math.floor(p.lat / dLat)}:${Math.floor(p.lon / dLon)}`; };
  const cells = new Map<string, Pt[]>();
  for (const p of pts) { const k = key(p); cells.set(k, [...(cells.get(k) ?? []), p]); }
  const seen = new Set<string>();
  const out: Cluster[] = [];
  for (const k of cells.keys()) {
    if (seen.has(k)) continue;
    const stack = [k], members: Pt[] = [];
    seen.add(k);
    while (stack.length) {
      const c = stack.pop()!;
      members.push(...(cells.get(c) ?? []));
      const [y, x] = c.split(":").map(Number) as [number, number];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const n = `${y + dy}:${x + dx}`;
        if (!seen.has(n) && cells.has(n)) { seen.add(n); stack.push(n); }
      }
    }
    if (members.length < minIncidents) continue;
    const center: LngLat = [members.reduce((a, p) => a + p.lon, 0) / members.length, members.reduce((a, p) => a + p.lat, 0) / members.length];
    const radiusKm = Math.max(3, Math.max(...members.map((p) => haversineM(center, [p.lon, p.lat]) / 1000)) + 3);
    const triggers: Record<string, number> = {};
    for (const p of members) triggers[p.trigger] = (triggers[p.trigger] ?? 0) + 1;
    out.push({ pts: members, center, radiusKm, nightShare: members.filter((p) => NIGHT(lagosHour(p.at))).length / members.length, triggers });
  }
  return out.sort((a, b) => b.pts.length - a.pts.length);
}

/** A 12-point ring around the cluster (corridor polygons are [lon, lat]). */
export function ringAround(center: LngLat, radiusKm: number, n = 12): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push([+(center[0] + (radiusKm / (111 * Math.cos((center[1] * Math.PI) / 180))) * Math.cos(a)).toFixed(5), +(center[1] + (radiusKm / 111) * Math.sin(a)).toFixed(5)]);
  }
  return out;
}

export async function refreshHotspots() {
  const s = await getAiSettings();
  const rows = await db.select({ lat: schema.incidents.lat, lon: schema.incidents.lon, at: schema.incidents.createdAt, trigger: schema.incidents.trigger }).from(schema.incidents)
    .where(and(gt(schema.incidents.createdAt, new Date(Date.now() - s.hotspotDays * 86_400_000)), isNotNull(schema.incidents.lat), isNotNull(schema.incidents.lon), notInArray(schema.incidents.status, ["false_alarm"]),
      notInArray(schema.incidents.trigger, ["signal_loss", "overdue", "missing_passenger"])));
  const pts = rows.map((r) => ({ lat: r.lat!, lon: r.lon!, at: r.at, trigger: r.trigger }));
  const corridors = await db.select().from(schema.riskCorridors).where(eq(schema.riskCorridors.active, true));
  let n = 0;
  for (const c of clusterIncidents(pts, s.hotspotCellKm, s.hotspotMinIncidents)) {
    if (corridors.some((k) => pointInPolygon(c.center, k.polygon as LngLat[]))) continue;
    const town = nearestTown(c.center);
    const sig = `${Math.round(c.center[1] * 20)}:${Math.round(c.center[0] * 20)}`; // ~5 km grid, stable between runs
    const night = c.nightShare >= 0.7;
    const violent = ["panic", "duress", "passenger_panic", "security"].reduce((a, t) => a + (c.triggers[t] ?? 0), 0) / c.pts.length;
    const severity = violent >= 0.5 || c.pts.length >= 2 * s.hotspotMinIncidents ? "high" : "medium";
    const kinds = Object.entries(c.triggers).sort((a, b) => b[1] - a[1]).map(([t, k]) => `${k} ${TRIGGER_LABEL[t as Trigger] ?? t}`).join(", ");
    const explanation = `${c.pts.length} incidents within ${Math.round(c.radiusKm)} km of ${town.name} in the last ${s.hotspotDays} days (${kinds}). ${Math.round(c.nightShare * 100)}% happened between 19:00 and 06:00 WAT${night ? ", so night-only hours are suggested" : ""}.`;
    const vals = { name: `Suggested: near ${town.name}, ${town.state}`, polygon: ringAround(c.center, c.radiusKm), center: c.center, incidentCount: c.pts.length, nightShare: Math.round(c.nightShare * 100) / 100, activeFromHour: night ? 19 : null, activeToHour: night ? 6 : null, severity: severity as "high" | "medium", triggers: c.triggers, explanation, updatedAt: new Date() };
    const [cur] = await db.select().from(schema.hotspotSuggestions).where(eq(schema.hotspotSuggestions.signature, sig));
    if (cur && cur.status !== "suggested") continue; // decided ones stay decided
    if (cur) await db.update(schema.hotspotSuggestions).set(vals).where(eq(schema.hotspotSuggestions.id, cur.id));
    else await db.insert(schema.hotspotSuggestions).values({ signature: sig, ...vals });
    n++;
  }
  return n;
}

/** Admin approves: a real risk corridor is created (versioned and audited like a hand-drawn one). */
export async function approveHotspot(v: Viewer, id: string, ip?: string | null) {
  const [h] = await db.select().from(schema.hotspotSuggestions).where(eq(schema.hotspotSuggestions.id, id));
  if (!h || h.status !== "suggested") return { error: "Suggestion not found or already decided." };
  const [c] = await db.insert(schema.riskCorridors).values({
    name: h.name.replace(/^Suggested: /, "").slice(0, 80), severity: h.severity, polygon: h.polygon, signalLossMin: 10, longStopMin: 10,
    activeFromHour: h.activeFromHour, activeToHour: h.activeToHour, notes: `From AI hotspot suggestion: ${h.explanation}`.slice(0, 500), updatedBy: v.user.id,
  }).returning();
  await db.insert(schema.corridorVersions).values({ corridorId: c.id, version: c.version, snapshot: c, changedBy: v.user.id });
  await db.update(schema.hotspotSuggestions).set({ status: "approved", corridorId: c.id, decidedBy: v.user.id, decidedAt: new Date() }).where(eq(schema.hotspotSuggestions.id, id));
  await audit(v.user.id, "corridor_create", "corridor", c.id, `v1 from hotspot suggestion ${id.slice(0, 8)}`, ip);
  await audit(v.user.id, "hotspot_approve", "hotspot", id, c.name, ip);
  return { ok: `Risk corridor "${c.name}" created. Adjust its shape on the map if needed.`, corridorId: c.id };
}

export async function dismissHotspot(v: Viewer, id: string, ip?: string | null) {
  await db.update(schema.hotspotSuggestions).set({ status: "dismissed", decidedBy: v.user.id, decidedAt: new Date() }).where(and(eq(schema.hotspotSuggestions.id, id), eq(schema.hotspotSuggestions.status, "suggested")));
  await audit(v.user.id, "hotspot_dismiss", "hotspot", id, null, ip);
  return { ok: "Dismissed." };
}
