import { Pagination } from "@/components/ui/Pagination";
import { DrillNumber } from "@/components/ui/Drill";
import { drillHref } from "@/lib/drill";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { asc, eq, isNull, or, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canManageParks, isSuper, isCentral, tenantIdsWith } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Field, Empty } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { ImportPanel } from "@/components/admin/ImportPanel";
import { savePark, setParkActiveAdmin } from "./actions";
import { ZONE_LABEL, ZONES } from "@/lib/zones";
import { PARK_FACILITIES } from "@/db/schema";
import { FACILITY_LABEL, UNION_VALUES } from "@/lib/parks";
import { StateLgaPicker } from "@/components/geo/StatePicker";

export const dynamic = "force-dynamic";
export const metadata = { title: "Motor parks" };

export default async function ParksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => canManageParks(x), "/admin/parks");
  const sp = await searchParams;
  const { zone = "", show } = sp;
  const paging = await pagingFor(v, sp);
  const platform = isSuper(v) || isCentral(v);
  const mine = tenantIdsWith(v, ["owner_admin"]);
  const parks = await db.select().from(schema.parks)
    .where(platform ? undefined : or(isNull(schema.parks.tenantId), mine.length ? inArray(schema.parks.tenantId, mine) : isNull(schema.parks.tenantId)))
    .orderBy(asc(schema.parks.zone), asc(schema.parks.name));
  const list = parks.filter((p) => (!zone || p.zone === zone) && (show === "all" || p.active));
  const authorities = platform ? await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(eq(schema.tenants.type, "park")) : [];
  const ops = platform ? await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants) : await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(inArray(schema.tenants.id, mine.length ? mine : ["00000000-0000-0000-0000-000000000000"]));
  const grouped = new Map<string, typeof list>();
  const zoneTotals = new Map<string, number>();
  for (const p of list) { const k = p.zone && p.zone in ZONE_LABEL ? p.zone : "—"; zoneTotals.set(k, (zoneTotals.get(k) ?? 0) + 1); }
  for (const p of pageSlice(list, paging)) {
    const k = p.zone && p.zone in ZONE_LABEL ? p.zone : "—";
    (grouped.get(k) ?? grouped.set(k, []).get(k)!).push(p);
  }
  return (
    <AdminPage v={v} active="/admin/parks" title="Motor parks" wide
      actions={<form className="flex gap-2"><select name="zone" defaultValue={zone} className="dark-field !w-40 !py-1"><option value="">All zones</option>{ZONES.map((z) => <option key={z} value={z}>{ZONE_LABEL[z]}</option>)}</select><button className="btn btn-ghost btn-sm">Filter</button></form>}>
      <Panel title="Import">
        <ImportPanel kind="parks" />
      </Panel>
      <Panel title="Add a park">
        <ParkForm ops={ops} platform={platform} authorities={authorities} />
      </Panel>
      {[...grouped.entries()].map(([z, items]) => (
        <Panel key={z} title={z in ZONE_LABEL ? ZONE_LABEL[z as keyof typeof ZONE_LABEL] : "Unzoned"} hint={<DrillNumber href={drillHref("parks", { zone: z, retired: show === "all" })}>{zoneTotals.get(z) ?? items.length}</DrillNumber>}>
          <ul className="divide-y divide-fg/5">
            {items.map((p) => (
              <li key={p.id} className="py-3">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                    <span className={`font-medium ${p.active ? "" : "text-snow/40 line-through"}`}>{p.name}</span>
                    <span className="text-snow/50">{p.state}{p.lga ? ` · ${p.lga}` : ""}</span>
                    {p.managingUnion && <Badge>{p.managingUnion}</Badge>}
                    {!p.tenantId && <Badge tone="info">shared</Badge>}
                    {!p.active && <Badge>closed</Badge>}
                    <span className="ml-auto text-xs text-snow/40 tabular">{p.lat.toFixed(3)}, {p.lon.toFixed(3)}</span>
                  </summary>
                  <div className="mt-3"><ParkForm ops={ops} platform={platform} park={p} authorities={authorities} /></div>
                </details>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
      {list.length === 0 && <Empty>No parks in this filter.</Empty>}
      <Pagination total={list.length} page={paging.page} size={paging.size} />
    </AdminPage>
  );
}

function ParkForm({ ops, platform, park, authorities = [] }: { ops: { id: string; name: string }[]; platform: boolean; park?: typeof schema.parks.$inferSelect; authorities?: { id: string; name: string }[] }) {
  const d = park;
  return (
    <div className="grid gap-2">
    <ActionForm action={savePark.bind(null, park?.id ?? null)} className="grid gap-2 sm:grid-cols-4">
      <Field label="Name" className="sm:col-span-2"><input name="name" required defaultValue={d?.name ?? ""} className="dark-field" /></Field>
      <div className="sm:col-span-2"><StateLgaPicker defaultState={d?.state} defaultLga={d?.lga} /></div>
      <Field label="Address" className="sm:col-span-2"><input name="address" defaultValue={d?.address ?? ""} className="dark-field" /></Field>
      <Field label="Latitude"><input name="lat" type="number" step="0.0001" required defaultValue={d?.lat ?? ""} className="dark-field" /></Field>
      <Field label="Longitude"><input name="lon" type="number" step="0.0001" required defaultValue={d?.lon ?? ""} className="dark-field" /></Field>
      <Field label="Union"><select name="managingUnion" className="dark-field" defaultValue={d?.managingUnion ?? ""}><option value="">—</option>{UNION_VALUES.map((u) => <option key={u}>{u}</option>)}</select></Field>
      <Field label="Radius (m)"><input name="radiusM" type="number" defaultValue={d?.radiusM ?? 300} className="dark-field" /></Field>
      <Field label="Capacity"><input name="capacity" type="number" defaultValue={d?.capacity ?? ""} className="dark-field" /></Field>
      <Field label="Hours"><input name="operatingHours" defaultValue={d?.operatingHours ?? ""} className="dark-field" /></Field>
      <Field label="Manager"><input name="managerName" defaultValue={d?.managerName ?? ""} className="dark-field" /></Field>
      <Field label="Manager phone"><input name="managerPhone" defaultValue={d?.managerPhone ?? ""} className="dark-field" /></Field>
      <Field label="Chairman"><input name="chairmanName" defaultValue={d?.chairmanName ?? ""} className="dark-field" /></Field>
      <Field label="Chairman phone"><input name="chairmanPhone" defaultValue={d?.chairmanPhone ?? ""} className="dark-field" /></Field>
      {platform && <Field label="Owner" className="sm:col-span-2"><select name="tenantId" className="dark-field" defaultValue={d?.tenantId ?? ""}><option value="">Platform (shared)</option>{ops.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
      {platform && <Field label="Park authority (destination scan-out)" className="sm:col-span-2"><select name="authorityTenantId" className="dark-field" defaultValue={d?.authorityTenantId ?? ""}><option value="">None</option>{authorities.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
      {!platform && ops[0] && <input type="hidden" name="tenantId" value={d?.tenantId ?? ops[0].id} />}
      <Field label="Notes" className="sm:col-span-4"><input name="notes" defaultValue={d?.notes ?? ""} className="dark-field" /></Field>
      <fieldset className="sm:col-span-4"><legend className="mb-1 text-xs text-snow/60">Facilities</legend>
        <div className="flex flex-wrap gap-3 text-sm">{PARK_FACILITIES.map((f) => (
          <label key={f} className="flex items-center gap-1"><input type="checkbox" name="facilities" value={f} defaultChecked={!!d?.facilities?.includes(f)} /> {FACILITY_LABEL[f]}</label>
        ))}</div>
      </fieldset>
      <div className="flex items-end gap-2 sm:col-span-4">
        <button className="btn btn-mint btn-sm">{park ? "Save" : "Add park"}</button>
      </div>
    </ActionForm>
    {/* Separate form: forms cannot be nested. */}
    {park && <ActionForm action={setParkActiveAdmin.bind(null, park.id, !park.active)}><button className="btn btn-ghost btn-sm">{park.active ? "Close park" : "Restore park"}</button></ActionForm>}
    </div>
  );
}
