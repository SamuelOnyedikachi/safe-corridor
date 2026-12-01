import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { isCentral, tenantIdsWith, OPERATOR_ROLES, agencyIds } from "@/lib/permissions";
import { TRIGGER_LABEL, verifyChain } from "@/lib/incidents";
import type { Trigger } from "@/lib/rules";
import { mapClientConfig } from "@/lib/map/config";
import { nearestTown } from "@/lib/towns";
import { StaffHeader } from "@/components/StaffHeader";
import { IncidentActions } from "./IncidentActions";
import IncidentMap from "./IncidentMap";
import type { LngLat } from "@/lib/geo";

export const dynamic = "force-dynamic";
const t = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await requireViewer(undefined, `/incidents/${id}`);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ i: schema.incidents, plate: schema.vehicles.plate, model: schema.vehicles.model, tenant: schema.tenants }).from(schema.incidents)
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.incidents.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.incidents.tenantId)).where(eq(schema.incidents.id, id));
  if (!row) notFound();
  const { i } = row;
  const operatorOk = v.isSuperAdmin || isCentral(v) || tenantIdsWith(v, OPERATOR_ROLES).includes(i.tenantId);
  const agencyOk = !!i.agencyTenantId && agencyIds(v).includes(i.agencyTenantId);
  if (!operatorOk && !agencyOk) redirect("/forbidden");
  const [events, chainOk, trip, agencies, users] = await Promise.all([
    db.select().from(schema.incidentEvents).where(eq(schema.incidentEvents.incidentId, id)).orderBy(asc(schema.incidentEvents.id)),
    verifyChain(id),
    i.tripId ? db.select({ t: schema.trips, r: schema.routes }).from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).where(eq(schema.trips.id, i.tripId)).then((x) => x[0]) : null,
    db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(eq(schema.tenants.type, "agency")),
    db.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users),
  ]);
  const track = i.tripId ? (await db.select({ lat: schema.positions.lat, lon: schema.positions.lon }).from(schema.positions).where(and(eq(schema.positions.tripId, i.tripId), eq(schema.positions.late, false))).orderBy(desc(schema.positions.at)).limit(200)).reverse().map((p) => [p.lon, p.lat] as LngLat) : [];
  const who = new Map(users.map((u) => [u.id, u.name]));
  const point: LngLat | null = i.lon != null && i.lat != null ? [i.lon, i.lat] : null;
  const near = point ? nearestTown(point) : null;
  const handedTo = agencies.find((a) => a.id === i.agencyTenantId)?.name ?? null;
  const statusColor = i.status === "open" ? "bg-alert text-white" : i.status === "confirmed" ? "bg-amber text-night" : i.status === "acknowledged" ? "bg-slate2 text-snow" : "bg-safe/20 text-safe";
  return (
    <div className="flex min-h-screen flex-col bg-night text-snow">
      <StaffHeader v={v} active="/control" />
      <div className="grid flex-1 lg:grid-cols-[1fr_440px]">
        <section className="relative min-h-[320px]"><IncidentMap config={mapClientConfig({ staff: true })} route={(trip?.r.path as LngLat[]) ?? []} track={track} point={point} /></section>
        <aside className="space-y-5 overflow-y-auto border-l border-line bg-panel p-5">
          <div>
            <Link href="/control" className="text-xs text-snow/50 hover:text-snow">← Control room</Link>
            <div className="mt-2 flex items-center gap-2"><span className={`pill capitalize ${statusColor}`}>{i.status.replace("_", " ")}</span><span className="pill bg-slate2 capitalize">{i.severity}</span>{i.silent && <span className="pill bg-slate2">silent alarm</span>}{i.legalHold && <span className="pill bg-amber/20 text-amber">legal hold</span>}</div>
            <h1 className="mt-2 text-2xl font-semibold">{TRIGGER_LABEL[i.trigger as Trigger]}</h1>
            <p className="text-sm text-snow/70">{row.tenant.name} · {row.plate}{row.model ? ` (${row.model})` : ""}{trip ? ` · ${trip.t.code} ${trip.r.origin} → ${trip.r.destination}` : ""}</p>
            <p className="mt-1 text-sm text-snow/50">{near ? `Near ${near.name}, ${near.state} · ` : ""}{point ? `${point[1].toFixed(5)}, ${point[0].toFixed(5)}` : "No position"}</p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-night p-2"><div className="text-snow/50">Raised</div><div className="font-semibold">{t(i.createdAt)}</div></div>
            <div className="rounded-lg bg-night p-2"><div className="text-snow/50">Room</div><div className="font-semibold capitalize">{i.owningRoom}{i.escalationLevel ? ` ↑${i.escalationLevel}` : ""}</div></div>
            <div className="rounded-lg bg-night p-2"><div className="text-snow/50">Agency</div><div className="font-semibold">{handedTo ?? "—"}</div></div>
          </div>
          {row.tenant.phone && <a href={`tel:${row.tenant.phone}`} className="btn btn-ghost w-full">Call operator duty line {row.tenant.phone}</a>}
          <IncidentActions id={i.id} status={i.status} canOperate={operatorOk} agencies={agencies} handedTo={handedTo} />
          {trip && <Link href={`/trips/${trip.t.id}/manifest?incident=${i.id}`} className="btn btn-ghost w-full">Open passenger manifest (logged)</Link>}
          <div>
            <div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold uppercase tracking-wider text-snow/60">Timeline</h2><span className={`pill ${chainOk ? "bg-safe/20 text-safe" : "bg-alert text-white"}`}>{chainOk ? "Hash chain verified" : "Chain broken"}</span></div>
            <ol className="relative space-y-3 border-l border-line pl-4">
              {events.map((e) => (
                <li key={e.id} className="text-sm">
                  <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-slate2 ring-2 ring-panel" />
                  <div className="flex justify-between gap-2"><b className="capitalize">{e.type.replace(/_/g, " ")}</b><span className="text-xs text-snow/40 tabular">{t(e.at)}</span></div>
                  {e.note && <p className="text-snow/70">{e.note}</p>}
                  <p className="text-xs text-snow/40">{e.actorUserId ? who.get(e.actorUserId) : "System"} · {e.hash.slice(0, 10)}</p>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}
