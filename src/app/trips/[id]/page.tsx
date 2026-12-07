import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { pagingFor } from "@/lib/paging.server";
import { opsScope, canSeeOps } from "@/lib/drillQueries";
import { TRIGGER_LABEL } from "@/lib/incidentMeta";
import type { Trigger } from "@/lib/rules";
import { AdminPage, Badge, Empty, Panel } from "@/components/admin/ui";
import { ZoneHistory } from "@/components/geofence/ZoneHistory";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trip" };
const fmt = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d) + " WAT" : "—");

/**
 * One trip for the control room: where it is, its group (operator, Private trips or Government trips), zone history,
 * traveller zone warnings (private trips) and alarms. Scoped like the control room; no passenger personal data here.
 */
export default async function TripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const v = await requireViewer(undefined, `/trips/${id}`);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const sp = await searchParams;
  const zonePaging = await pagingFor(v, sp, "zones");
  const [row] = await db.select({ t: schema.trips, r: schema.routes, veh: schema.vehicles, tenant: schema.tenants, driver: schema.users.displayName })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId)).where(eq(schema.trips.id, id));
  if (!row) notFound();
  const scope = await opsScope(v);
  const incidents = await db.select().from(schema.incidents).where(eq(schema.incidents.tripId, id)).orderBy(desc(schema.incidents.createdAt)).limit(20);
  const allowed = scope.all || (!scope.all && (scope.tenantIds.includes(row.t.tenantId) || incidents.some((i) => scope.incidentIds.includes(i.id))));
  if (!canSeeOps(scope) || !allowed) redirect("/forbidden");
  const priv = row.t.kind === "private";
  const [pt] = priv ? await db.select().from(schema.privateTrips).where(eq(schema.privateTrips.tripId, id)) : [];
  const alerts = priv ? await db.select().from(schema.travellerAlerts).where(eq(schema.travellerAlerts.tripId, id)).orderBy(desc(schema.travellerAlerts.createdAt)).limit(30) : [];
  const [convoy] = row.t.convoyId ? await db.select().from(schema.convoys).where(eq(schema.convoys.id, row.t.convoyId)) : [];
  const group = row.tenant.groupKind === "private" ? "Private trips" : row.tenant.groupKind === "government" ? "Government trips" : "Operator";
  const facts: [string, React.ReactNode][] = [
    [group === "Operator" ? "Operator" : "Group", <span key="g">{row.tenant.name}{group !== "Operator" && <Badge tone={priv ? "info" : "warn"}>{group}</Badge>}</span>],
    ["Vehicle", `${row.veh.plate}${row.veh.model ? ` · ${row.veh.model}` : ""}`],
    [priv ? "Route" : "Route", `${priv && pt ? pt.originLabel : row.r.origin} → ${priv && pt ? pt.destLabel : row.r.destination}`],
    ["Status", <span key="s" className="capitalize">{row.t.status}</span>],
    ["Departed", fmt(row.t.departedAt)],
    [priv ? "Expected arrival" : "Scheduled", priv && pt ? fmt(pt.expectedArrivalAt) : fmt(row.t.scheduledAt)],
    ["Last position", row.t.lastFixAt ? `${fmt(row.t.lastFixAt)}${row.t.lastSpeedKph != null ? ` · ${Math.round(row.t.lastSpeedKph)} km/h` : ""}` : "No signal yet"],
    ...(priv && pt ? [["Last check-in", pt.lastCheckinAt ? fmt(pt.lastCheckinAt) : "None yet"] as [string, React.ReactNode]] : [["Driver", row.driver ?? "Not assigned"] as [string, React.ReactNode]]),
    ...(convoy ? [["Convoy", <Link key="c" href={`/control/convoys#${convoy.code}`} className="text-mint hover:underline">{convoy.name} ({convoy.code})</Link>] as [string, React.ReactNode]] : []),
  ];
  return (
    <AdminPage v={v} active="/control" title={`Trip ${row.t.code}`} back={{ fallback: "/control", label: "Back" }} actions={<span className="flex gap-2"><Link href="/control" className="btn btn-ghost btn-sm">Control room</Link>{!priv && <Link href={`/trips/${id}/manifest`} className="btn btn-ghost btn-sm">Manifest (audited)</Link>}</span>}>
      <Panel title={priv ? "Private trip" : convoy ? "Convoy vehicle" : "Trip"}>
        <dl className="grid gap-3 text-sm sm:grid-cols-2" data-testid="trip-facts">
          {facts.map(([k, val]) => <div key={k}><dt className="text-xs text-snow/50">{k}</dt><dd className="mt-0.5 flex flex-wrap items-center gap-2">{val}</dd></div>)}
        </dl>
      </Panel>
      {priv && (
        <Panel title="Zone warnings to the traveller" id="warnings" info={{ text: "No-go, restricted, advisory and risk zones warn the traveller in the app. The control room is alerted for no-go zones, or when a warning is not acknowledged.", doc: "geofences#private-trips" }}>
          {alerts.length === 0 ? <Empty>No zone warnings on this trip.</Empty> : (
            <div className="overflow-x-auto"><table className="sc-table" data-testid="traveller-warnings">
              <thead><tr><th>When (WAT)</th><th>Zone</th><th>Acknowledged</th><th>Control room</th></tr></thead>
              <tbody>{alerts.map((a) => (
                <tr key={a.id}>
                  <td className="tabular">{fmt(a.createdAt).replace(" WAT", "")}</td>
                  <td>{a.zoneName}<span className="ml-1.5 text-xs text-snow/45">{a.zoneKind === "no_go" ? "No-go zone" : a.zoneKind === "restricted" ? "Restricted zone" : a.zoneType === "corridor" ? "Risk zone" : "Advisory"}</span></td>
                  <td>{a.ackAt ? <Badge tone="ok">{fmt(a.ackAt).replace(" WAT", "")}</Badge> : <Badge tone="warn">Not yet</Badge>}</td>
                  <td>{a.incidentId ? <Link href={`/incidents/${a.incidentId}`}><Badge tone="bad">{a.zoneKind === "no_go" ? "Alarm (no-go zone)" : "Alarm (not acknowledged)"}</Badge></Link> : <span className="text-snow/50">Not needed</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Panel>
      )}
      <section id="zones"><Panel title="Zone history"><ZoneHistory v={v} filter={{ trip: id }} paging={zonePaging} name="zones" hide={["trip"]} empty="No geofence, advisory or park events on this trip yet." /></Panel></section>
      <Panel title="Alarms">
        {incidents.length === 0 ? <Empty>No alarms on this trip.</Empty> : (
          <ul className="space-y-1.5 text-sm">{incidents.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2"><Link href={`/incidents/${i.id}`} className="font-medium text-mint hover:underline">{TRIGGER_LABEL[i.trigger as Trigger] ?? i.trigger}</Link><Badge tone={i.severity === "high" ? "bad" : i.severity === "medium" ? "warn" : "mute"}>{i.severity}</Badge><span className="capitalize text-snow/60">{i.status.replace("_", " ")}</span><span className="text-xs text-snow/45">{fmt(i.createdAt)}</span></li>
          ))}</ul>
        )}
      </Panel>
    </AdminPage>
  );
}
