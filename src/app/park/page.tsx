import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { fitPage } from "@/lib/paging";
import Link from "next/link";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";
import { StaffHeader } from "@/components/StaffHeader";
import { NewTripForm } from "./NewTripForm";
import { NavIcon } from "@/components/nav/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Park" };
const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const STATUS: Record<string, string> = { scheduled: "bg-fg/5", boarding: "bg-amber/20", departed: "bg-safe/15 text-safe", arrived: "bg-fg/5 text-snow/50", cancelled: "bg-alert/10 text-alert" };

export default async function ParkPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer(undefined, "/park");
  const tids = v.isSuperAdmin ? (await db.select({ id: schema.tenants.id }).from(schema.tenants).where(inArray(schema.tenants.type, ["company", "park", "fleet"]))).map((x) => x.id) : tenantIdsWith(v, ["park_clerk", "owner_admin"]);
  const paging = await pagingFor(v, await searchParams);
  if (!tids.length) return <div><StaffHeader v={v} dark={false} /><p className="p-6">No park access.</p></div>;
  const recent = and(inArray(schema.trips.tenantId, tids), sql`${schema.trips.scheduledAt} > now() - interval '2 days'`);
  const [{ n: tripTotal } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).where(recent);
  const pg = fitPage(paging, tripTotal);
  const [tenants, routes, vehicles, drivers, parks, trips] = await Promise.all([
    db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).where(inArray(schema.tenants.id, tids)),
    db.select({ id: schema.routes.id, name: schema.routes.name, tenantId: schema.routes.tenantId }).from(schema.routes).where(and(inArray(schema.routes.tenantId, tids), eq(schema.routes.active, true))),
    db.select({ id: schema.vehicles.id, name: sql<string>`${schema.vehicles.plate} || ' · ' || ${schema.vehicles.seats} || ' seats'`, tenantId: schema.vehicles.tenantId }).from(schema.vehicles).where(and(inArray(schema.vehicles.tenantId, tids), eq(schema.vehicles.active, true), sql`coalesce(${schema.vehicles.fleetStatus}, 'active') = 'active'`)),
    db.select({ id: schema.drivers.userId, name: schema.users.displayName, tenantId: schema.drivers.tenantId }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(and(inArray(schema.drivers.tenantId, tids), eq(schema.users.status, "active"))),
    db.select({ id: schema.parks.id, name: schema.parks.name, tenantId: schema.parks.tenantId }).from(schema.parks).where(and(eq(schema.parks.active, true), or(isNull(schema.parks.tenantId), inArray(schema.parks.tenantId, tids)))),
    db.select({ t: schema.trips, route: schema.routes.name, plate: schema.vehicles.plate, pax: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id})` })
      .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
      .where(recent).orderBy(desc(schema.trips.scheduledAt)).limit(pg.size).offset(pg.offset),
  ]);
  const defaultAt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(Date.now() + 3_600_000)).replace(" ", "T");
  return (
    <div className="min-h-screen">
      <StaffHeader v={v} active="/park" />
      <main className="mx-auto max-w-5xl space-y-6 p-5">
        <section className="card p-5">
          <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold" data-testid="park-new-heading"><NavIcon name="CalendarPlus" size="sm" />New departure</h1>
          <NewTripForm tenants={tenants} routes={routes} vehicles={vehicles} drivers={drivers} parks={parks} defaultAt={defaultAt} />
        </section>
        <section id="recent-departures" data-k="Departures, last 2 days" className="card overflow-hidden">
          <h2 className="flex items-center gap-2 border-b border-fg/5 p-4 font-semibold" data-testid="park-recent-heading"><NavIcon name="History" size="sm" />Departures, last 2 days</h2>
          <ul>
            {trips.map(({ t, route, plate, pax }) => (
              <li key={t.id} className="border-b border-fg/5 last:border-0">
                <Link href={`/park/trips/${t.id}`} className="flex items-center gap-4 p-4 hover:bg-fg/[.02]">
                  <span className="w-24 font-semibold tabular">{t.code}</span>
                  <span className="flex-1"><span className="font-medium">{route}</span><span className="block text-xs text-snow/50">{plate} · {fmt(t.scheduledAt)} WAT</span></span>
                  <span className="text-sm tabular text-snow/60">{pax} pax</span>
                  <span className={`pill capitalize ${STATUS[t.status]}`}>{t.status}</span>
                </Link>
              </li>
            ))}
            {trips.length === 0 && <li className="p-6 text-center text-snow/50">No departures yet.</li>}
          </ul>
          <div className="p-3"><Pagination total={tripTotal} page={pg.page} size={pg.size} /></div>
        </section>
      </main>
    </div>
  );
}
