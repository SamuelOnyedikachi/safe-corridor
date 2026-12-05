import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canSeeConvoys } from "@/lib/nav";
import { canManageConvoy, convoyGroups, listConvoys, CONVOY_STATUS_LABEL, type ConvoyStatus } from "@/lib/convoys";
import { lagosDate } from "@/lib/schedules";
import { AdminPage, Badge, Empty, Field, Panel } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { newConvoy, convoyStatus } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Convoys" };
const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d) : "—");
const TONE: Record<ConvoyStatus, "info" | "ok" | "mute" | "bad"> = { planned: "info", moving: "ok", arrived: "mute", cancelled: "bad" };

/** Government trips: convoys planned and run by the group's own staff. Each vehicle's trip shows in the control room as usual. */
export default async function ConvoysPage() {
  const v = await requireViewer(canSeeConvoys, "/control/convoys");
  const [manage, see] = await Promise.all([convoyGroups(v, true), convoyGroups(v, false)]);
  const convoys = await listConvoys(see.map((g) => g.id));
  const ids = manage.map((g) => g.id);
  const [routes, vehicles] = ids.length ? await Promise.all([
    db.select({ id: schema.routes.id, name: schema.routes.name, tenantId: schema.routes.tenantId }).from(schema.routes).where(and(inArray(schema.routes.tenantId, ids), eq(schema.routes.active, true))).orderBy(schema.routes.name),
    db.select({ id: schema.vehicles.id, plate: schema.vehicles.plate, model: schema.vehicles.model, tenantId: schema.vehicles.tenantId }).from(schema.vehicles).where(and(inArray(schema.vehicles.tenantId, ids), eq(schema.vehicles.active, true))).orderBy(schema.vehicles.plate),
  ]) : [[], []];
  const today = lagosDate(new Date());
  return (
    <AdminPage v={v} active="/control/convoys" title="Convoys" actions={<Link href="/control" className="btn btn-ghost btn-sm">Control room</Link>}>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-snow/60">
        <li>Government groups plan and run their own convoys.</li>
        <li>Each convoy vehicle is tracked as a trip.</li>
        <li>Alarms, geofences and zone history work as usual.</li>
        <li>Convoys never show on the public map.</li>
      </ul>
      {manage.map((g) => (
        <Panel key={g.id} title={`Plan a convoy · ${g.name}`} icon="Flag">
          <ActionForm action={newConvoy} resetOnOk className="grid gap-3 sm:grid-cols-6">
            <input type="hidden" name="tenantId" value={g.id} />
            <Field label="Name" className="sm:col-span-2"><input name="name" required minLength={3} maxLength={80} placeholder="e.g. Ministerial visit, Lokoja" className="dark-field" /></Field>
            <Field label="Route" className="sm:col-span-2"><select name="routeId" required className="dark-field">{routes.filter((r) => r.tenantId === g.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="Date (WAT)"><input type="date" name="date" required defaultValue={today} className="dark-field" /></Field>
            <Field label="Time (WAT)"><input type="time" name="time" required defaultValue="08:00" className="dark-field" /></Field>
            <fieldset className="sm:col-span-6"><legend className="mb-1 text-xs font-semibold text-snow/70">Vehicles</legend>
              <div className="flex flex-wrap gap-2">{vehicles.filter((x) => x.tenantId === g.id).map((x) => (
                <label key={x.id} className="flex items-center gap-2 rounded-lg bg-fg/5 px-2.5 py-1.5 text-sm ring-1 ring-line"><input type="checkbox" name="vehicleId" value={x.id} className="accent-[var(--color-mint)]" /><span className="tabular">{x.plate}</span><span className="text-xs text-snow/50">{x.model}</span></label>
              ))}{vehicles.every((x) => x.tenantId !== g.id) && <span className="text-sm text-snow/50">No vehicles yet. Add them in Fleet &amp; routes.</span>}</div>
            </fieldset>
            <Field label="Notes (not shown to the public)" className="sm:col-span-5"><input name="notes" maxLength={300} className="dark-field" /></Field>
            <div className="self-end"><button className="btn btn-mint btn-sm w-full">Plan convoy</button></div>
          </ActionForm>
        </Panel>
      ))}
      <Panel title={`${convoys.length} convoy${convoys.length === 1 ? "" : "s"}`} icon="Flag">
        {convoys.length === 0 ? <Empty>No convoys yet.</Empty> : (
          <ul className="space-y-3" data-testid="convoy-list">{convoys.map((c) => (
            <li key={c.id} id={c.code} className="rounded-xl bg-fg/5 p-3 ring-1 ring-line">
              <div className="flex flex-wrap items-center gap-2">
                <b>{c.name}</b><span className="tabular text-xs text-snow/50">{c.code}</span><Badge tone={TONE[c.status as ConvoyStatus] ?? "mute"}>{CONVOY_STATUS_LABEL[c.status as ConvoyStatus] ?? c.status}</Badge>
                <span className="text-xs text-snow/55">{c.group} · {c.route ?? "—"} · {c.status === "moving" ? `departed ${fmt(c.departedAt)}` : `departs ${fmt(c.scheduledAt)}`} WAT</span>
                {canManageConvoy(v, c.tenantId) && <span className="ml-auto flex gap-1.5">
                  {c.status === "planned" && <ActionForm action={convoyStatus.bind(null, c.id, "moving")} compact><button className="btn btn-mint btn-sm">Start convoy</button></ActionForm>}
                  {c.status === "moving" && <ActionForm action={convoyStatus.bind(null, c.id, "arrived")} compact><button className="btn btn-mint btn-sm">Mark arrived</button></ActionForm>}
                  {(c.status === "planned" || c.status === "moving") && <ActionForm action={convoyStatus.bind(null, c.id, "cancelled")} compact confirm={`Cancel convoy ${c.code}?`}><button className="btn btn-ghost btn-sm">Cancel</button></ActionForm>}
                </span>}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">{c.vehicles.map((t) => (
                <Link key={t.id} href={`/trips/${t.id}`} className={`rounded-lg px-2 py-1 text-xs ring-1 hover:bg-fg/10 ${t.alarms ? "bg-alert/15 ring-alert/40" : "bg-night ring-line"}`}>
                  <span className="tabular font-semibold">{t.plate}</span> <span className="text-snow/50">{t.code} · {t.status}{t.driver ? ` · ${t.driver}` : ""}{t.alarms ? ` · ${t.alarms} alarm${t.alarms > 1 ? "s" : ""}` : ""}</span>
                </Link>
              ))}</div>
              {c.notes && <p className="mt-1.5 text-xs text-snow/50">{c.notes}</p>}
            </li>
          ))}</ul>
        )}
      </Panel>
    </AdminPage>
  );
}
