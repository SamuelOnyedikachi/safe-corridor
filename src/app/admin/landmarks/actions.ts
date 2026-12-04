"use server";
import { checkStateLga } from "@/lib/ngGeo";
import { getActiveViewer } from "@/lib/guard";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp } from "@/lib/auth";
import { canManageAdvisories } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { LANDMARK_KINDS, type LandmarkKind } from "@/lib/advisories";
import { parseLandmarks } from "@/lib/landmarks";
import type { ActionResult } from "@/components/admin/ActionForm";

const str = (fd: FormData, k: string, max = 200) => { const v = String(fd.get(k) ?? "").trim(); return v ? v.slice(0, max) : null; };
const isKind = (k: string | null): k is LandmarkKind => !!k && k in LANDMARK_KINDS;

function read(fd: FormData) {
  const name = str(fd, "name", 120), kind = str(fd, "kind"), lat = Number(fd.get("lat")), lon = Number(fd.get("lon"));
  if (!name || name.length < 2) return { error: "Give the landmark a name." } as const;
  if (!isKind(kind)) return { error: "Pick a type." } as const;
  if (!(lat >= 3.5 && lat <= 14.5 && lon >= 2 && lon <= 15.5)) return { error: "Latitude and longitude must be inside Nigeria (e.g. 7.80, 6.74)." } as const;
  const geo = checkStateLga(str(fd, "state", 40));
  if (!geo.ok) return { error: geo.error } as const;
  return { data: { name, kind, lat, lon, state: geo.state, phone: str(fd, "phone", 30), notes: str(fd, "notes", 300), source: str(fd, "source", 200) ?? "manual", verified: fd.get("verified") === "on" } } as const;
}

export async function createLandmark(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Not allowed." };
  const r = read(fd); if ("error" in r) return { error: r.error };
  const [row] = await db.insert(schema.landmarks).values({ ...r.data, createdBy: v!.user.id }).returning({ id: schema.landmarks.id });
  await audit(v!.user.id, "landmark_create", "landmark", row.id, `${r.data.kind}: ${r.data.name}`, await clientIp());
  revalidatePath("/admin/landmarks");
  return { ok: `Added ${r.data.name}.`, at: Date.now() };
}

export async function updateLandmark(id: string, _: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Not allowed." };
  const r = read(fd); if ("error" in r) return { error: r.error };
  const done = await db.update(schema.landmarks).set({ ...r.data, active: fd.get("active") !== "off", updatedAt: new Date() }).where(eq(schema.landmarks.id, id)).returning({ id: schema.landmarks.id });
  if (!done.length) return { error: "Landmark not found." };
  await audit(v!.user.id, "landmark_update", "landmark", id, r.data.name, await clientIp());
  revalidatePath("/admin/landmarks");
  return { ok: "Saved.", at: Date.now() };
}

export async function deleteLandmark(id: string, _: ActionResult, __: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Not allowed." };
  const [row] = await db.delete(schema.landmarks).where(eq(schema.landmarks.id, id)).returning({ name: schema.landmarks.name });
  if (!row) return { error: "Landmark not found." };
  await audit(v!.user.id, "landmark_delete", "landmark", id, row.name, await clientIp());
  revalidatePath("/admin/landmarks");
  return { ok: "Deleted." };
}

/** Bulk import from a cited open dataset. Replaces earlier rows from the same source, so a re-import does not duplicate. */
export async function importLandmarks(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!canManageAdvisories(v)) return { error: "Not allowed." };
  const source = str(fd, "source", 200);
  if (!source || source.length < 8) return { error: "Cite the source (dataset name, publisher, URL and licence) so others can check it." };
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV or GeoJSON file." };
  if (file.size > 7_500_000) return { error: "File is larger than 7.5 MB. Split it into parts." };
  const fk = str(fd, "kind");
  let parsed;
  try { parsed = parseLandmarks(await file.text(), isKind(fk) ? fk : null); } catch (e) { return { error: e instanceof Error ? e.message : "Could not read that file." }; }
  if (!parsed.rows.length) return { error: `No usable rows (skipped ${parsed.skipped}). Each row needs a name, a type and a position inside Nigeria.` };
  const replace = fd.get("replace") === "on";
  await db.transaction(async (tx) => {
    if (replace) await tx.delete(schema.landmarks).where(and(eq(schema.landmarks.source, source), eq(schema.landmarks.isDemo, false)));
    for (let i = 0; i < parsed.rows.length; i += 500) await tx.insert(schema.landmarks).values(parsed.rows.slice(i, i + 500).map((r) => ({ ...r, source, createdBy: v!.user.id })));
  });
  await audit(v!.user.id, "landmark_import", "landmark", null, `${parsed.rows.length} rows from "${source}"${replace ? " (replaced earlier rows from this source)" : ""}, skipped ${parsed.skipped}`, await clientIp());
  revalidatePath("/admin/landmarks");
  return { ok: `Imported ${parsed.rows.length} landmark${parsed.rows.length === 1 ? "" : "s"}${parsed.skipped ? `, skipped ${parsed.skipped}` : ""}.`, at: Date.now() };
}
