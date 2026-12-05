import { Pagination } from "@/components/ui/Pagination";
import { DrillNumber } from "@/components/ui/Drill";
import { drillHref } from "@/lib/drill";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { asc, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { adminTenantIds, canAdminister } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Field, Empty, TYPE_LABEL } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { createOrg } from "../actions";
import { StatePicker } from "@/components/geo/StatePicker";

export const dynamic = "force-dynamic";
export const metadata = { title: "Organisations" };
const ROOM: Record<string, string> = { own: "Own control room", central: "Central 24/7 room", auto: "Own room if it has control staff" };

export default async function OrgsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer(canAdminister, "/admin/orgs");
  const ids = adminTenantIds(v);
  const sp = await searchParams;
  const { q = "", type = "" } = sp;
  const paging = await pagingFor(v, sp);
  const rows = await db.select({
    t: schema.tenants,
    staff: sql<number>`(select count(distinct m.user_id)::int from memberships m where m.tenant_id = ${schema.tenants.id} and m.role <> 'driver')`,
    drivers: sql<number>`(select count(*)::int from drivers d where d.tenant_id = ${schema.tenants.id})`,
    vehicles: sql<number>`(select count(*)::int from vehicles x where x.tenant_id = ${schema.tenants.id} and x.active)`,
  }).from(schema.tenants).where(ids === null ? undefined : inArray(schema.tenants.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])).orderBy(asc(schema.tenants.type), asc(schema.tenants.name));
  const list = rows.filter(({ t }) => (!type || t.type === type) && (!q || t.name.toLowerCase().includes(q.toLowerCase())));
  return (
    <AdminPage v={v} active="/admin/orgs" title="Organisations">
      {v.isSuperAdmin && (
        <Panel title="New organisation">
          <ActionForm action={createOrg} resetOnOk className="grid gap-3 sm:grid-cols-6">
            <Field label="Name" className="sm:col-span-2"><input name="name" required placeholder="e.g. Kogo Express" className="dark-field" /></Field>
            <Field label="Type"><select name="type" className="dark-field" defaultValue="company">{["company", "park", "fleet", "agency"].map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}<option value="government">Government trips group</option></select></Field>
            <Field label="State"><StatePicker /></Field>
            <Field label="Duty phone"><input name="phone" placeholder="0803 000 0000" className="dark-field" /></Field>
            <Field label="Alarms go to"><select name="controlRoom" className="dark-field" defaultValue="auto"><option value="auto">Auto</option><option value="own">Own room</option><option value="central">Central room</option></select></Field>
            <div className="sm:col-span-6"><button className="btn btn-mint btn-sm">Create organisation</button></div>
          </ActionForm>
        </Panel>
      )}
      <Panel title={`${list.length} organisation${list.length === 1 ? "" : "s"}`} right={
        <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Search" className="dark-field !w-40 !py-1" />
          <select name="type" defaultValue={type} className="dark-field !w-36 !py-1"><option value="">All types</option>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button className="btn btn-ghost btn-sm">Filter</button></form>}>
        {list.length === 0 ? <Empty>No organisations match.</Empty> : (
          <div className="overflow-x-auto"><table className="sc-table">
            <thead><tr><th>Name</th><th>Type</th><th>Alarms</th><th>Staff</th><th>Drivers</th><th>Vehicles</th><th>Status</th></tr></thead>
            <tbody>{pageSlice(list, paging).map(({ t, staff, drivers, vehicles }) => (
              <tr key={t.id}>
                <td><Link href={`/admin/orgs/${t.id}`} className="font-medium hover:underline">{t.name}</Link>{t.isDemo && <span className="ml-2"><Badge tone="info">sample</Badge></span>}<div className="text-xs text-snow/45">{t.state ?? "—"}{t.phone ? ` · ${t.phone}` : ""}</div></td>
                <td className="text-snow/70">{t.groupKind === "government" ? "Government trips" : t.groupKind === "private" ? "Private trips" : TYPE_LABEL[t.type]}</td>
                <td className="text-xs text-snow/60">{t.type === "agency" || t.type === "platform" ? "—" : ROOM[t.controlRoom] ?? t.controlRoom}</td>
                <td><DrillNumber value={staff} href={`/admin/staff?org=${t.id}`}>{staff}</DrillNumber></td><td><DrillNumber value={drivers} href={drillHref("drivers", { operator: t.id })}>{drivers}</DrillNumber></td><td><DrillNumber value={vehicles} href={drillHref("vehicles", { operator: t.id })}>{vehicles}</DrillNumber></td>
                <td>{t.status === "active" ? <Badge tone="ok">active</Badge> : <Badge tone="bad">suspended</Badge>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
        <Pagination total={list.length} page={paging.page} size={paging.size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}
