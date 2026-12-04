import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canManageAdvisories } from "@/lib/permissions";
import { LANDMARK_KINDS } from "@/lib/landmarkKinds";
import { FACILITY_LEVELS } from "@/lib/facilities";
import { AdminPage, Panel, Badge, Field, Empty } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { LandmarkIcon } from "@/components/LandmarkIcon";
import { approveLandmark, bulkApproveLandmarks, importOsmSnapshot, rejectLandmark } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Landmark review" };
const KINDS = Object.entries(LANDMARK_KINDS);
const PAGE = 40;
const osmUrl = (id: string) => `https://www.openstreetmap.org/${id}`;

/**
 * Review queue for imported places. Health facilities always wait here; possible duplicates too. The suggestion (rules or AI)
 * pre-fills the form, the source name and tags are shown beside it, and nothing is shown on alerts until an admin approves.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ kind?: string; status?: string; page?: string }> }) {
  const v = await requireViewer(canManageAdvisories, "/admin/landmarks/review");
  const { kind = "", status = "pending", page = "1" } = await searchParams;
  const p = Math.max(1, Number(page) || 1);
  const where: SQL[] = [eq(schema.landmarks.reviewStatus, ["pending", "approved", "rejected"].includes(status) ? status : "pending")];
  if (kind && kind in LANDMARK_KINDS) where.push(eq(schema.landmarks.kind, kind));
  const w = and(...where);
  const [rows, [{ n }], counts] = await Promise.all([
    db.select().from(schema.landmarks).where(w).orderBy(asc(schema.landmarks.highwayDistanceM), asc(schema.landmarks.name)).limit(PAGE).offset((p - 1) * PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.landmarks).where(w),
    db.select({ kind: schema.landmarks.kind, status: schema.landmarks.reviewStatus, n: sql<number>`count(*)::int` }).from(schema.landmarks).groupBy(schema.landmarks.kind, schema.landmarks.reviewStatus),
  ]);
  const pendingBy = new Map(counts.filter((c) => c.status === "pending").map((c) => [c.kind, c.n]));
  const total = (st: string) => counts.filter((c) => c.status === st).reduce((s, c) => s + c.n, 0);
  const q = (o: Record<string, string>) => `?${new URLSearchParams({ kind, status, ...o }).toString()}`;
  return (
    <AdminPage v={v} active="/admin/landmarks/review" title="Landmark review">
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        {(["pending", "approved", "rejected"] as const).map((st) => <a key={st} href={q({ status: st, page: "1" })} className={`btn btn-sm ${status === st ? "btn-mint" : "btn-ghost"}`}>{st[0].toUpperCase() + st.slice(1)} · {total(st)}</a>)}
        <span className="mx-2 h-5 w-px bg-line" />
        <a href={q({ kind: "", page: "1" })} className={`btn btn-sm ${!kind ? "btn-mint" : "btn-ghost"}`}>All kinds</a>
        {KINDS.filter(([k]) => counts.some((c) => c.kind === k)).map(([k, nm]) => (
          <a key={k} href={q({ kind: k, page: "1" })} className={`btn btn-sm inline-flex items-center gap-1.5 ${kind === k ? "btn-mint" : "btn-ghost"}`}><LandmarkIcon kind={k} size={16} />{nm}{pendingBy.get(k) ? <span className="text-amber"> · {pendingBy.get(k)}</span> : null}</a>
        ))}
      </div>
      {v.isSuperAdmin && (
        <Panel title="Import from the OpenStreetMap snapshot" info={{ text: "Loads the saved OpenStreetMap snapshot. Safe to repeat; your edits are kept.", doc: "map-data#osm-import" }} className="mb-4">
          <ActionForm action={importOsmSnapshot} className="flex flex-wrap items-end gap-3">
            <Field label="Scope"><select name="scope" className="dark-field"><option value="all">All kinds</option><option value="health">Hospitals and health facilities only</option></select></Field>
            <label className="flex items-center gap-2 pb-2 text-sm text-snow/70"><input type="checkbox" name="ai" /> AI clean-up suggestions (needs “Landmark clean-up suggestions” on)</label>
            <button className="btn btn-mint btn-sm">Import</button>
          </ActionForm>
        </Panel>
      )}
      <Panel title={`${n} ${status}`}>
        {rows.length === 0 ? <Empty>Nothing {status} here.</Empty> : (
          <>
            {status === "pending" && (
              <ActionForm action={bulkApproveLandmarks} className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-fg/5 p-2 text-sm" compact>
                <span className="text-snow/60">Approve with the suggested names:</span>
                {rows.map((l) => <input key={l.id} type="hidden" name="id" value={l.id} />)}
                <button className="btn btn-ghost btn-sm">Approve all {rows.length} on this page</button>
              </ActionForm>
            )}
            {status === "pending" && kind && (pendingBy.get(kind) ?? 0) > rows.length && (
              <ActionForm action={bulkApproveLandmarks} confirm={`Approve every pending ${LANDMARK_KINDS[kind as keyof typeof LANDMARK_KINDS]} (except possible duplicates) with its suggested name?`} className="mb-3 flex items-center gap-2 text-sm" compact>
                <input type="hidden" name="allOfKind" value={kind} />
                <button className="btn btn-ghost btn-sm">Approve all {pendingBy.get(kind)} pending {LANDMARK_KINDS[kind as keyof typeof LANDMARK_KINDS]} (duplicates stay)</button>
              </ActionForm>
            )}
            <div className="divide-y divide-line">
              {rows.map((l) => {
                const s = l.suggestion;
                return (
                  <details key={l.id} className="sc-row py-2" data-testid="review-row">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                      <LandmarkIcon kind={l.kind} />
                      <span className="font-medium">{l.name}</span>
                      {s?.name && s.name !== l.name && <span className="text-xs text-mint">→ {s.name}</span>}
                      {s?.by === "ai" && <Badge tone="info">AI suggested</Badge>}
                      {l.duplicateOf && <Badge tone="warn">Possible duplicate</Badge>}
                      {s?.level && <Badge>{FACILITY_LEVELS[s.level as keyof typeof FACILITY_LEVELS] ?? s.level}</Badge>}
                      <span className="ml-auto text-xs text-snow/50">{[l.lga, l.state].filter(Boolean).join(", ")} · {l.highwayDistanceM != null ? `${l.highwayDistanceM < 1000 ? `${l.highwayDistanceM} m` : `${(l.highwayDistanceM / 1000).toFixed(1)} km`} from ${l.highwayName}` : ""}</span>
                    </summary>
                    <div className="mt-3 grid gap-4 pl-1 lg:grid-cols-2">
                      <div className="space-y-1 text-xs text-snow/60">
                        <p>Source name: <b className="text-snow/80">{l.originalName ?? "—"}</b></p>
                        <p>Position: {l.lat.toFixed(5)}, {l.lon.toFixed(5)} {l.osmId && <a className="underline" href={osmUrl(l.osmId)} target="_blank" rel="noreferrer">open on OpenStreetMap</a>}</p>
                        <p>Source: {l.source}{l.osmId ? ` · ${l.osmId}` : ""}</p>
                        {l.tags && <p className="break-words">Tags: {Object.entries(l.tags).map(([k, x]) => `${k}=${x}`).join(" · ")}</p>}
                        {s?.notes && <p>Note: {s.notes}</p>}
                        {l.rejectReason && <p className="text-alert">Rejected: {l.rejectReason}</p>}
                      </div>
                      <div className="space-y-2">
                        <ActionForm action={approveLandmark.bind(null, l.id)} className="grid gap-2 sm:grid-cols-2">
                          <Field label="Name" className="sm:col-span-2"><input name="name" required defaultValue={s?.name || l.name} className="dark-field" /></Field>
                          <Field label="Type"><select name="kind" defaultValue={l.kind} className="dark-field">{KINDS.map(([k, nm]) => <option key={k} value={k}>{nm}</option>)}</select></Field>
                          <Field label="Level"><select name="level" defaultValue={l.level ?? s?.level ?? ""} className="dark-field"><option value="">—</option>{Object.entries(FACILITY_LEVELS).map(([k, nm]) => <option key={k} value={k}>{nm}</option>)}</select></Field>
                          <Field label="Phone (from the source, or one you checked)"><input name="phone" defaultValue={l.phone ?? s?.phones?.[0] ?? ""} className="dark-field" /></Field>
                          <label className="flex items-end gap-2 pb-2 text-sm text-snow/70"><input type="checkbox" name="verified" defaultChecked={l.verified} /> I have confirmed it (call or visit)</label>
                          <div className="sm:col-span-2"><button className="btn btn-mint btn-sm">{status === "approved" ? "Save" : "Approve"}</button></div>
                        </ActionForm>
                        {status !== "rejected" && (
                          <ActionForm action={rejectLandmark.bind(null, l.id)} className="flex gap-2" compact>
                            <input name="reason" placeholder="Reason, e.g. closed, duplicate, not a hospital" className="dark-field !py-1" />
                            <button className="btn btn-ghost btn-sm !text-alert">Reject</button>
                          </ActionForm>
                        )}
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          </>
        )}
        {n > PAGE && (
          <div className="mt-3 flex justify-between text-sm">
            {p > 1 ? <a className="underline" href={q({ page: String(p - 1) })}>Previous</a> : <span />}
            <span className="text-snow/50">Page {p} of {Math.ceil(n / PAGE)}</span>
            {p * PAGE < n ? <a className="underline" href={q({ page: String(p + 1) })}>Next</a> : <span />}
          </div>
        )}
      </Panel>
    </AdminPage>
  );
}
