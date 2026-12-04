import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Field, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { DAY_NAMES, describeDays, lagosDate } from "@/lib/schedules";
import { createSchedule, setScheduleActive, updateSchedule } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Schedules" };
const NONE = ["00000000-0000-0000-0000-000000000000"];

export default async function SchedulesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || tenantIdsWith(x, ["owner_admin", "park_clerk"]).length > 0, "/admin/schedules");
  const paging = await pagingFor(v, await searchParams);
  const ids = v.isSuperAdmin ? null : tenantIdsWith(v, ["owner_admin", "park_clerk"]);
  const inScope = <T extends { tenantId: unknown }>(t: T) => (ids === null ? undefined : inArray(t.tenantId as never, ids.length ? ids : NONE));
  const [tenants, routes, vehicles, parks, drivers, rows] = await Promise.all([
    db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(and(eq(schema.tenants.status, "active"), ids === null ? undefined : inArray(schema.tenants.id, ids.length ? ids : NONE))),
    db.select().from(schema.routes).where(and(eq(schema.routes.active, true), inScope(schema.routes))).orderBy(asc(schema.routes.name)),
    db.select().from(schema.vehicles).where(and(eq(schema.vehicles.active, true), inScope(schema.vehicles))).orderBy(asc(schema.vehicles.plate)),
    db.select().from(schema.parks).where(and(eq(schema.parks.active, true), inScope(schema.parks))).orderBy(asc(schema.parks.name)),
    db.select({ userId: schema.drivers.userId, tenantId: schema.drivers.tenantId, name: schema.users.displayName }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(and(eq(schema.users.status, "active"), inScope(schema.drivers))),
    db.select({
      s: schema.schedules, route: schema.routes.name, plate: schema.vehicles.plate, operator: schema.tenants.name, park: schema.parks.name, driver: schema.users.displayName,
      next: sql<Date | null>`(select min(t.scheduled_at) from trips t where t.schedule_id = ${schema.schedules.id} and t.scheduled_at >= now() and t.status in ('scheduled','boarding'))`,
    }).from(schema.schedules).innerJoin(schema.routes, eq(schema.routes.id, schema.schedules.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.schedules.vehicleId))
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.schedules.tenantId)).leftJoin(schema.parks, eq(schema.parks.id, schema.schedules.parkId)).leftJoin(schema.users, eq(schema.users.id, schema.schedules.driverUserId))
      .where(inScope(schema.schedules)).orderBy(asc(schema.tenants.name), asc(schema.schedules.departTime)),
  ]);
  const many = tenants.length > 1;
  const tn = new Map(tenants.map((t) => [t.id, t.name]));
  const pre = (tid: string | null | undefined) => (many ? `${(tid && tn.get(tid)) || (tid ? "?" : "Shared")} · ` : "");
  const today = lagosDate(new Date());

  const Fields = ({ s }: { s?: typeof schema.schedules.$inferSelect }) => (<>
    <Field label="Route" className="sm:col-span-2"><select name="routeId" required defaultValue={s?.routeId ?? ""} className="dark-field"><option value="" disabled>Choose a route</option>{routes.map((r) => <option key={r.id} value={r.id}>{pre(r.tenantId)}{r.name}</option>)}</select></Field>
    <Field label="Vehicle"><select name="vehicleId" required defaultValue={s?.vehicleId ?? ""} className="dark-field"><option value="" disabled>Choose</option>{vehicles.map((x) => <option key={x.id} value={x.id}>{pre(x.tenantId)}{x.plate}</option>)}</select></Field>
    <Field label="Departs (WAT)"><input name="departTime" type="time" required defaultValue={s?.departTime ?? "06:30"} className="dark-field" /></Field>
    <Field label="Driver (optional)"><select name="driverUserId" defaultValue={s?.driverUserId ?? ""} className="dark-field"><option value="">Assign later</option>{drivers.map((d) => <option key={d.userId} value={d.userId}>{pre(d.tenantId)}{d.name}</option>)}</select></Field>
    <Field label="Park (optional)"><select name="parkId" defaultValue={s?.parkId ?? ""} className="dark-field"><option value="">None</option>{parks.map((p) => <option key={p.id} value={p.id}>{pre(p.tenantId)}{p.name}</option>)}</select></Field>
    <fieldset className="sm:col-span-3"><legend className="mb-1 text-xs text-snow/55">Runs on</legend>
      <div className="flex flex-wrap gap-1.5">{DAY_NAMES.map((d, i) => (
        <label key={d} className="flex cursor-pointer items-center gap-1.5 rounded-md bg-fg/5 px-2.5 py-1.5 text-sm ring-1 ring-line has-[:checked]:bg-mint/15 has-[:checked]:text-mint has-[:checked]:ring-mint/40">
          <input type="checkbox" name="days" value={i + 1} defaultChecked={s ? s.days.includes(String(i + 1)) : i < 6} className="sr-only" />{d}</label>))}</div>
    </fieldset>
    <Field label="From"><input name="validFrom" type="date" defaultValue={s?.validFrom ?? today} className="dark-field" /></Field>
    <Field label="Until (optional)"><input name="validTo" type="date" defaultValue={s?.validTo ?? ""} className="dark-field" /></Field>
    <Field label="Notes" className="sm:col-span-4"><input name="notes" defaultValue={s?.notes ?? ""} placeholder="e.g. Express, no stops before Lokoja" className="dark-field" /></Field>
  </>);

  return (
    <AdminPage v={v} active="/admin/schedules" title="Schedules">
      <Panel title="New schedule">
        {routes.length && vehicles.length ? (
          <ActionForm action={createSchedule} resetOnOk className="grid gap-3 sm:grid-cols-6"><Fields /><div className="sm:col-span-6"><button className="btn btn-mint btn-sm">Save schedule</button></div></ActionForm>
        ) : <Empty>Add a route and a vehicle first.</Empty>}
      </Panel>
      <Panel title={`${rows.length} schedule${rows.length === 1 ? "" : "s"}`} className="mt-4">
        {rows.length === 0 ? <Empty>No schedules yet.</Empty> : (
          <div className="divide-y divide-line">
            {pageSlice(rows, paging).map(({ s, route, plate, operator, park, driver, next }) => (
              <details key={s.id} className="sc-row py-2">
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="w-14 font-semibold tabular text-snow">{s.departTime}</span>
                  <span className="font-medium">{route}</span>
                  <span className="text-snow/55">{describeDays(s.days)}</span>
                  {!s.active && <Badge>Paused</Badge>}
                  {s.validTo && s.validTo < today && <Badge tone="warn">Ended</Badge>}
                  <span className="ml-auto text-xs text-snow/50">{many ? `${operator} · ` : ""}{plate}{driver ? ` · ${driver}` : ""}{park ? ` · ${park}` : ""} · next {next ? fmtWat(new Date(next)) : "—"}</span>
                </summary>
                <div className="mt-3 space-y-3 pl-1">
                  <ActionForm action={updateSchedule.bind(null, s.id)} className="grid gap-3 sm:grid-cols-6"><Fields s={s} /><div className="sm:col-span-6"><button className="btn btn-mint btn-sm">Save changes</button></div></ActionForm>
                  <ActionForm action={setScheduleActive.bind(null, s.id, !s.active)} compact confirm={s.active ? "Pause this schedule? Empty upcoming trips are removed." : undefined}>
                    <button className="btn btn-ghost btn-sm">{s.active ? "Pause schedule" : "Resume schedule"}</button>
                  </ActionForm>
                </div>
              </details>
            ))}
          </div>
        )}
        <Pagination total={rows.length} page={paging.page} size={paging.size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}
