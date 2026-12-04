import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { adminTenantIds } from "@/lib/permissions";
import { directoryScope } from "@/lib/directory";
import { nameSimilarity, normPlate } from "./local";

/**
 * Duplicate finder. Everything here is computed locally (plates, hashes, character trigrams); people's names are never sent to
 * a provider. Nothing is merged automatically: an admin decides each pair, and every decision is audited and remembered so the
 * pair does not come back.
 */
export type DupEntity = "vehicle" | "driver" | "passenger";
export type DupPair = { entity: DupEntity; aId: string; bId: string; a: string; b: string; score: number; reason: string; tenant: string | null; canMerge: boolean; canNoShow?: boolean; context?: string };

const pairKey = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w, i) => (i === 0 ? w : `${w[0]}.`)).join(" ");

async function decided(entity: DupEntity) {
  const rows = await db.select({ a: schema.duplicateDecisions.aId, b: schema.duplicateDecisions.bId }).from(schema.duplicateDecisions).where(eq(schema.duplicateDecisions.entity, entity));
  return new Set(rows.map((r) => `${r.a}|${r.b}`));
}

export async function findDuplicates(v: Viewer): Promise<Record<DupEntity, DupPair[]>> {
  const tids = adminTenantIds(v);
  const tenants = new Map((await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants)).map((t) => [t.id, t.name]));
  const out: Record<DupEntity, DupPair[]> = { vehicle: [], driver: [], passenger: [] };

  // Vehicles: same plate once spaces and dashes are removed, or one look-alike character (O/0, I/1, S/5, B/8…) or two swapped
  // characters apart. Fleet plates in sequence (DEMO-101 / DEMO-102) are not flagged. Same organisation can be merged.
  const vs = await db.select().from(schema.vehicles).where(tids === null ? undefined : tids.length ? inArray(schema.vehicles.tenantId, tids) : sql`false`);
  const vDone = await decided("vehicle");
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
    const a = vs[i]!, b = vs[j]!;
    const pa = normPlate(a.plate), pb = normPlate(b.plate);
    const exact = pa === pb;
    const close = !exact && plateSlip(pa, pb);
    if (!exact && !close) continue;
    const [x, y] = pairKey(a.id, b.id);
    if (vDone.has(`${x}|${y}`)) continue;
    const [A, B] = x === a.id ? [a, b] : [b, a];
    out.vehicle.push({ entity: "vehicle", aId: A.id, bId: B.id, a: `${A.plate}${A.active ? "" : " (retired)"}`, b: `${B.plate}${B.active ? "" : " (retired)"}`, score: exact ? 98 : 80, reason: exact ? "Same plate apart from spaces or dashes" : "Plates differ by one look-alike or swapped character (typing slip?)", tenant: A.tenantId === B.tenantId ? tenants.get(A.tenantId) ?? null : `${tenants.get(A.tenantId)} / ${tenants.get(B.tenantId)}`, canMerge: A.tenantId === B.tenantId && A.active && B.active });
  }

  // Drivers: same NIN (hash), same licence number, or near-identical names in the same organisation.
  const ds = await db.select({ d: schema.drivers, name: schema.users.displayName, status: schema.users.status }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId))
    .where(tids === null ? undefined : tids.length ? inArray(schema.drivers.tenantId, tids) : sql`false`);
  const dDone = await decided("driver");
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
    const a = ds[i]!, b = ds[j]!;
    let score = 0, reason = "";
    if (a.d.ninHash && a.d.ninHash === b.d.ninHash) { score = 99; reason = "Same NIN"; }
    else if (a.d.licenseNo && b.d.licenseNo && normPlate(a.d.licenseNo) === normPlate(b.d.licenseNo)) { score = 95; reason = "Same licence number"; }
    else if (a.d.tenantId === b.d.tenantId) { const s = nameSimilarity(a.name, b.name); if (s >= 0.9) { score = Math.round(s * 85); reason = "Very similar name in the same organisation"; } }
    if (!score) continue;
    const [x, y] = pairKey(a.d.userId, b.d.userId);
    if (dDone.has(`${x}|${y}`)) continue;
    const [A, B] = x === a.d.userId ? [a, b] : [b, a];
    out.driver.push({ entity: "driver", aId: A.d.userId, bId: B.d.userId, a: `${A.name}${A.status !== "active" ? ` (${A.status})` : ""}`, b: `${B.name}${B.status !== "active" ? ` (${B.status})` : ""}`, score, reason, tenant: A.d.tenantId === B.d.tenantId ? tenants.get(A.d.tenantId) ?? null : `${tenants.get(A.d.tenantId)} / ${tenants.get(B.d.tenantId)}`, canMerge: A.d.tenantId === B.d.tenantId && A.status === "active" && B.status === "active" && A.d.userId !== v.user.id && B.d.userId !== v.user.id });
  }

  // Passengers: the directory scope decides which manifests this admin may see. Names are shown as initials only.
  const ds2 = await directoryScope(v);
  const tripFilter = ds2.kind === "all" ? undefined
    : ds2.kind === "operator" ? inArray(schema.trips.tenantId, ds2.tenantIds)
    : ds2.kind === "incidents" ? (ds2.incidentIds.length ? inArray(schema.trips.id, db.select({ id: schema.incidents.tripId }).from(schema.incidents).where(and(inArray(schema.incidents.id, ds2.incidentIds), isNotNull(schema.incidents.tripId))) as never) : sql`false`)
    : sql`false`;
  const pax = await db.select({ p: schema.passengers, code: schema.trips.code, tenantId: schema.trips.tenantId, status: schema.trips.status, closed: schema.trips.manifestClosedAt }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId))
    .where(and(sql`${schema.trips.scheduledAt} > now() - interval '30 days'`, or(isNotNull(schema.passengers.phoneHash), isNotNull(schema.passengers.ninHash)), tripFilter));
  const pDone = await decided("passenger");
  const byPhone = new Map<string, typeof pax>(), byNin = new Map<string, typeof pax>();
  for (const r of pax) {
    if (r.p.phoneHash) byPhone.set(`${r.p.tripId}|${r.p.phoneHash}`, [...(byPhone.get(`${r.p.tripId}|${r.p.phoneHash}`) ?? []), r]);
    if (r.p.ninHash) byNin.set(r.p.ninHash, [...(byNin.get(r.p.ninHash) ?? []), r]);
  }
  const seen = new Set<string>();
  const push = (a: (typeof pax)[number], b: (typeof pax)[number], score: number, reason: string, sameTrip: boolean) => {
    const [x, y] = pairKey(a.p.id, b.p.id);
    if (pDone.has(`${x}|${y}`) || seen.has(`${x}|${y}`)) return;
    seen.add(`${x}|${y}`);
    const [A, B] = x === a.p.id ? [a, b] : [b, a];
    const open = sameTrip && !B.closed && (B.status === "scheduled" || B.status === "boarding") && B.p.boardingStatus !== "no_show";
    out.passenger.push({ entity: "passenger", aId: A.p.id, bId: B.p.id, a: `${initials(decrypt(A.p.nameEnc))} · seat ${A.p.seatNo} · ${A.code}`, b: `${initials(decrypt(B.p.nameEnc))} · seat ${B.p.seatNo} · ${B.code}`, score, reason, tenant: tenants.get(A.tenantId) ?? null, canMerge: false, canNoShow: open, context: sameTrip ? "same trip" : "different trips" });
  };
  for (const g of byPhone.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const s = nameSimilarity(decrypt(g[i]!.p.nameEnc), decrypt(g[j]!.p.nameEnc));
    push(g[i]!, g[j]!, s >= 0.8 ? 95 : 70, s >= 0.8 ? "Same phone and name on two seats of one trip (double entry?)" : "Same phone on two seats of one trip (could be a family booking)", true);
  }
  for (const g of byNin.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const s = nameSimilarity(decrypt(g[i]!.p.nameEnc), decrypt(g[j]!.p.nameEnc));
    if (g[i]!.p.tripId === g[j]!.p.tripId) push(g[i]!, g[j]!, 99, "Same NIN twice on one trip", true);
    else if (s < 0.75) push(g[i]!, g[j]!, 75, "Same NIN under different names", false);
  }
  for (const k of Object.keys(out) as DupEntity[]) out[k].sort((a, b) => b.score - a.score);
  return out;
}

async function record(v: Viewer, entity: DupEntity, aId: string, bId: string, decision: string, note: string | null, ip?: string | null) {
  const [x, y] = pairKey(aId, bId);
  await db.insert(schema.duplicateDecisions).values({ entity, aId: x, bId: y, decision, note, decidedBy: v.user.id })
    .onConflictDoUpdate({ target: [schema.duplicateDecisions.entity, schema.duplicateDecisions.aId, schema.duplicateDecisions.bId], set: { decision, note, decidedBy: v.user.id, decidedAt: new Date() } });
  await audit(v.user.id, `duplicate_${decision}`, entity, y, `${entity} ${x.slice(0, 8)} / ${y.slice(0, 8)}${note ? `: ${note}` : ""}`, ip);
}

/** Is this pair still a pair this viewer is allowed to act on? (Recomputed server side; never trust ids from the form.) */
async function findPair(v: Viewer, entity: DupEntity, aId: string, bId: string) {
  const all = await findDuplicates(v);
  const [x, y] = pairKey(aId, bId);
  return all[entity].find((p) => p.aId === x && p.bId === y) ?? null;
}

export async function markNotDuplicate(v: Viewer, entity: DupEntity, aId: string, bId: string, ip?: string | null) {
  if (!(await findPair(v, entity, aId, bId))) return { error: "That pair is no longer listed for you." };
  await record(v, entity, aId, bId, "not_duplicate", null, ip);
  return { ok: "Marked as different. It will not be suggested again." };
}

export async function markSamePerson(v: Viewer, aId: string, bId: string, ip?: string | null) {
  if (!(await findPair(v, "passenger", aId, bId))) return { error: "That pair is no longer listed for you." };
  await record(v, "passenger", aId, bId, "same_person", "linked; records kept for the manifests", ip);
  return { ok: "Recorded as the same person. Both manifest entries are kept (manifests are legal records)." };
}

/** Double entry on an open manifest: the duplicate seat becomes a no-show (not deleted). */
export async function noShowDuplicate(v: Viewer, aId: string, bId: string, dropId: string, ip?: string | null) {
  const p = await findPair(v, "passenger", aId, bId);
  if (!p || !p.canNoShow || (dropId !== p.aId && dropId !== p.bId)) return { error: "Only a double entry on an open manifest can be marked." };
  await db.update(schema.passengers).set({ boardingStatus: "no_show" }).where(eq(schema.passengers.id, dropId));
  await record(v, "passenger", aId, bId, "double_entry_removed", `seat entry ${dropId.slice(0, 8)} set to no-show`, ip);
  return { ok: "The duplicate seat entry is now a no-show." };
}

/** Merge vehicle `dropId` into `keepId` (same organisation): trips, schedules, devices and positions move; the dropped one is retired. */
export async function mergeVehicles(v: Viewer, keepId: string, dropId: string, ip?: string | null) {
  const p = await findPair(v, "vehicle", keepId, dropId);
  if (!p || !p.canMerge || keepId === dropId) return { error: "These vehicles cannot be merged (different organisations or already retired)." };
  const [drop] = await db.select().from(schema.vehicles).where(eq(schema.vehicles.id, dropId));
  await db.transaction(async (tx) => {
    for (const t of [schema.trips, schema.schedules, schema.devices, schema.positions, schema.incidents] as const) await tx.update(t).set({ vehicleId: keepId } as never).where(eq(t.vehicleId, dropId));
    await tx.update(schema.vehicles).set({ active: false, fleetStatus: "decommissioned" }).where(eq(schema.vehicles.id, dropId));
  });
  await record(v, "vehicle", keepId, dropId, "merged", `kept ${keepId.slice(0, 8)}, retired ${drop?.plate ?? dropId.slice(0, 8)}`, ip);
  return { ok: `Merged. ${drop?.plate ?? "The duplicate"} is retired and its trips, schedules and trackers now point at the kept vehicle.` };
}

/** Merge driver `dropId` into `keepId` (same organisation): trips and schedules move; the dropped account is suspended. */
export async function mergeDrivers(v: Viewer, keepId: string, dropId: string, ip?: string | null) {
  const p = await findPair(v, "driver", keepId, dropId);
  if (!p || !p.canMerge || keepId === dropId) return { error: "These drivers cannot be merged (different organisations or not active)." };
  await db.transaction(async (tx) => {
    await tx.update(schema.trips).set({ driverUserId: keepId }).where(eq(schema.trips.driverUserId, dropId));
    await tx.update(schema.schedules).set({ driverUserId: keepId }).where(eq(schema.schedules.driverUserId, dropId));
    await tx.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, dropId));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, dropId));
  });
  await record(v, "driver", keepId, dropId, "merged", `kept ${keepId.slice(0, 8)}, suspended ${dropId.slice(0, 8)}`, ip);
  return { ok: "Merged. The duplicate driver account is suspended and its trips and schedules moved to the kept driver." };
}

const LOOK_ALIKE = new Set(["0O", "0D", "0Q", "1I", "1L", "2Z", "5S", "6G", "8B"].flatMap((p) => [p, p[1]! + p[0]!]));
/** Same length and either one look-alike character different, or two neighbouring characters swapped. */
export function plateSlip(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 6) return false;
  const diff = [...a].map((c, k) => (c !== b[k] ? k : -1)).filter((k) => k >= 0);
  if (diff.length === 1) return LOOK_ALIKE.has(a[diff[0]!]! + b[diff[0]!]!);
  return diff.length === 2 && diff[1] === diff[0]! + 1 && a[diff[0]!] === b[diff[1]!] && a[diff[1]!] === b[diff[0]!];
}
