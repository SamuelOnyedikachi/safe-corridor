import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canManageAdvisories } from "@/lib/permissions";
import { LANDMARK_KINDS } from "@/lib/advisories";
import { AdminPage, Panel, Badge, Field, Empty } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { createLandmark, deleteLandmark, importLandmarks, updateLandmark } from "./actions";
import { StatePicker } from "@/components/geo/StatePicker";

export const dynamic = "force-dynamic";
export const metadata = { title: "Landmarks" };
const KINDS = Object.entries(LANDMARK_KINDS);
const PAGE = 100;

function Fields({ l }: { l?: typeof schema.landmarks.$inferSelect }) {
  return (<>
    <Field label="Name" className="sm:col-span-2"><input name="name" required defaultValue={l?.name} placeholder="e.g. Lokoja Divisional Police HQ" className="dark-field" /></Field>
    <Field label="Type"><select name="kind" defaultValue={l?.kind ?? "police"} className="dark-field">{KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
    <Field label="Latitude"><input name="lat" required inputMode="decimal" defaultValue={l?.lat} placeholder="7.8023" className="dark-field" /></Field>
    <Field label="Longitude"><input name="lon" required inputMode="decimal" defaultValue={l?.lon} placeholder="6.7333" className="dark-field" /></Field>
    <Field label="State"><StatePicker defaultValue={l?.state} /></Field>
    <Field label="Phone"><input name="phone" defaultValue={l?.phone ?? ""} placeholder="0803 000 0000" className="dark-field" /></Field>
    <Field label="Source" className="sm:col-span-2"><input name="source" defaultValue={l?.source ?? ""} placeholder="Who confirmed it, e.g. site visit 2 Dec 2026" className="dark-field" /></Field>
    <Field label="Notes" className="sm:col-span-2"><input name="notes" defaultValue={l?.notes ?? ""} placeholder="Gate on the left after the bridge" className="dark-field" /></Field>
    <label className="flex items-end gap-2 pb-2 text-sm text-snow/70"><input type="checkbox" name="verified" defaultChecked={l?.verified} /> Verified</label>
  </>);
}

export default async function LandmarksPage({ searchParams }: { searchParams: Promise<{ q?: string; kind?: string; page?: string }> }) {
  const v = await requireViewer(canManageAdvisories, "/admin/landmarks");
  const { q = "", kind = "", page = "1" } = await searchParams;
  const p = Math.max(1, Number(page) || 1);
  const where: SQL[] = [];
  if (kind && kind in LANDMARK_KINDS) where.push(eq(schema.landmarks.kind, kind));
  if (q) where.push(or(ilike(schema.landmarks.name, `%${q}%`), ilike(schema.landmarks.state, `%${q}%`))!);
  const w = where.length ? and(...where) : undefined;
  const [rows, [{ n }], counts] = await Promise.all([
    db.select().from(schema.landmarks).where(w).orderBy(asc(schema.landmarks.state), asc(schema.landmarks.name)).limit(PAGE).offset((p - 1) * PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.landmarks).where(w),
    db.select({ kind: schema.landmarks.kind, demo: schema.landmarks.isDemo, n: sql<number>`count(*)::int` }).from(schema.landmarks).groupBy(schema.landmarks.kind, schema.landmarks.isDemo),
  ]);
  const demoN = counts.filter((c) => c.demo).reduce((s, c) => s + c.n, 0);
  return (
    <AdminPage v={v} active="/admin/landmarks" title="Landmarks" subtitle="Police, hospitals, FRSC and fuel stations shown as “nearest help” on every alert.">
      {demoN > 0 && <p className="mb-4 rounded-lg bg-amber/10 px-3 py-2 text-sm text-amber ring-1 ring-amber/30">{demoN} simulated landmarks are loaded with the live-map simulation. They are made up, marked Simulated, and are removed when the demo data is removed. Replace them with real, checked entries before going live.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Add a landmark" hint="Enter what you have checked. Coordinates can be copied from the map toolkit or a phone.">
          <ActionForm action={createLandmark} resetOnOk className="grid gap-3 sm:grid-cols-3"><Fields /><div className="sm:col-span-3"><button className="btn btn-mint btn-sm">Add landmark</button></div></ActionForm>
        </Panel>
        <Panel title="Import from an open dataset" hint={<>CSV with <code>name, kind, lat, lon</code> (optional state, phone, notes), or GeoJSON points. OSM-style <code>amenity</code> tags are understood. Imported rows start unverified.</>}>
          <ActionForm action={importLandmarks} className="grid gap-3 sm:grid-cols-3">
            <Field label="File" className="sm:col-span-3"><input type="file" name="file" accept=".csv,.geojson,.json,text/csv,application/geo+json" required className="dark-field" /></Field>
            <Field label="Source and licence (required)" className="sm:col-span-2"><input name="source" required placeholder="e.g. OpenStreetMap contributors, ODbL, export 2 Dec 2026" className="dark-field" /></Field>
            <Field label="Type if the file has none"><select name="kind" className="dark-field" defaultValue=""><option value="">From file</option>{KINDS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
            <label className="flex items-center gap-2 text-sm text-snow/70 sm:col-span-3"><input type="checkbox" name="replace" /> Replace rows imported earlier from the same source</label>
            <div className="sm:col-span-3"><button className="btn btn-mint btn-sm">Import</button></div>
          </ActionForm>
        </Panel>
      </div>
      <Panel title={`${n} landmark${n === 1 ? "" : "s"}`} className="mt-4" right={
        <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Name or state" className="dark-field !w-40 !py-1" />
          <select name="kind" defaultValue={kind} className="dark-field !w-36 !py-1"><option value="">All types</option>{KINDS.map(([k, nm]) => <option key={k} value={k}>{nm}</option>)}</select>
          <button className="btn btn-ghost btn-sm">Filter</button></form>}>
        {rows.length === 0 ? <Empty>No landmarks yet. Add one above or import a dataset.</Empty> : (
          <div className="divide-y divide-line">
            {rows.map((l) => (
              <details key={l.id} className="sc-row py-2">
                <summary className="flex cursor-pointer items-center gap-3 text-sm">
                  <Badge tone={l.kind === "police" ? "info" : l.kind === "hospital" ? "bad" : l.kind === "frsc" ? "warn" : "mute"}>{LANDMARK_KINDS[l.kind as keyof typeof LANDMARK_KINDS] ?? l.kind}</Badge>
                  <span className="font-medium">{l.name}</span>
                  {l.isDemo && <Badge tone="warn">Simulated</Badge>}
                  {!l.active && <Badge>Hidden</Badge>}
                  {l.verified && <Badge tone="ok">Verified</Badge>}
                  <span className="ml-auto text-xs text-snow/50">{l.state ?? ""} · {l.lat.toFixed(4)}, {l.lon.toFixed(4)}</span>
                </summary>
                <div className="mt-3 space-y-3 pl-1">
                  <p className="text-xs text-snow/50">Source: {l.source}</p>
                  <ActionForm action={updateLandmark.bind(null, l.id)} className="grid gap-3 sm:grid-cols-3">
                    <Fields l={l} />
                    <Field label="Shown on alerts"><select name="active" defaultValue={l.active ? "on" : "off"} className="dark-field"><option value="on">Yes</option><option value="off">No, hidden</option></select></Field>
                    <div className="sm:col-span-3"><button className="btn btn-mint btn-sm">Save</button></div>
                  </ActionForm>
                  <ActionForm action={deleteLandmark.bind(null, l.id)} confirm={`Delete ${l.name}?`} compact><button className="btn btn-ghost btn-sm !text-alert">Delete</button></ActionForm>
                </div>
              </details>
            ))}
          </div>
        )}
        {n > PAGE && (
          <div className="mt-3 flex justify-between text-sm">
            {p > 1 ? <a className="underline" href={`?q=${encodeURIComponent(q)}&kind=${kind}&page=${p - 1}`}>Previous</a> : <span />}
            {p * PAGE < n ? <a className="underline" href={`?q=${encodeURIComponent(q)}&kind=${kind}&page=${p + 1}`}>Next</a> : <span />}
          </div>
        )}
      </Panel>
    </AdminPage>
  );
}
