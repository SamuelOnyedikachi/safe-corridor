import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { redirect } from "next/navigation";
import { and, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { tenantIdsWith } from "@/lib/permissions";
import { AppShell, appMetadata, Card, Empty } from "@/components/app/AppShell";
import { Scanner } from "@/components/app/Scanner";
import { AutoRefresh } from "@/components/AutoRefresh";
import { appSignOut, parkArrive, scanOut } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("park");
const hhmm = (d: Date | null) => d ? new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d) : "—";

/** Destination park: vehicles heading here and arrived, passengers scanned out (disembarked). */
export default async function ParkApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await getActiveViewer();
  if (!v || !canUseApp(v, "park")) redirect("/app/park/login");
  const sp = await searchParams;
  const tab = sp.tab ?? "arrivals";
  const paging = await pagingFor(v, sp);
  if (tab === "scan") return <AppShell slug="park" tab="scan" title="Scan out"><Card><Scanner action={scanOut} label="Scan out" /></Card></AppShell>;
  if (tab === "me") {
    return (
      <AppShell slug="park" tab="me" title="Me">
        <Card><p className="text-lg font-semibold">{v.user.displayName}</p><p className="text-sm text-snow/55">{v.memberships.map((m) => m.tenantName).filter((x, i, a) => a.indexOf(x) === i).join(", ")}</p></Card>
        <form action={appSignOut.bind(null, "park")}><button className="btn btn-ghost w-full">Sign out</button></form>
      </AppShell>
    );
  }
  const authorities = tenantIdsWith(v, ["park_manager"]);
  const parks = v.isSuperAdmin ? null : authorities.length ? (await db.select({ id: schema.parks.id }).from(schema.parks).where(inArray(schema.parks.authorityTenantId, authorities))).map((p) => p.id) : [];
  const ops = tenantIdsWith(v, ["park_clerk", "owner_admin"]);
  const scope = parks === null ? undefined : or(
    parks.length ? or(inArray(schema.trips.destParkId, parks), inArray(schema.routes.destParkId, parks)) : sql`false`,
    ops.length ? inArray(schema.trips.tenantId, ops) : sql`false`,
  );
  const trips = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, op: schema.tenants.name,
    n: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id} and p.boarding_status <> 'no_show')`,
    out: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id} and p.disembarked_at is not null)` })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(and(inArray(schema.trips.status, ["departed", "arrived"]), gt(schema.trips.scheduledAt, new Date(Date.now() - 36 * 3_600_000)), scope)).orderBy(desc(schema.trips.scheduledAt)).limit(300);
  return (
    <AppShell slug="park" tab="arrivals" title="Arrivals">
      <AutoRefresh seconds={20} />
      {trips.length === 0 && <Empty>No vehicles on the way.</Empty>}
      {pageSlice(trips, paging).map(({ t, r, plate, op, n, out }) => (
        <div key={t.id} className="rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10" data-testid="park-trip">
          <div className="flex items-center justify-between"><b className="tabular">{t.code}</b><span className={`pill capitalize ${t.status === "arrived" ? "bg-safe/20 text-safe" : "bg-amber/20 text-amber"}`}>{t.status === "departed" ? `on the way · ${Math.round((t.progress ?? 0) * 100)}%` : `arrived ${hhmm(t.arrivedAt)}`}</span></div>
          <p className="mt-1 text-sm">{r.origin} → {r.destination}</p>
          <p className="text-xs text-snow/50">{plate} · {op} · {t.arrivedBy === "geofence" ? "arrival detected at the park gate" : t.arrivedBy === "staff" ? "arrival marked by staff" : ""}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded bg-fg/10"><div className="h-full bg-safe" style={{ width: `${n ? Math.round((out / n) * 100) : 0}%` }} /></div>
          <p className="mt-1 text-xs text-snow/55">{out}/{n} passengers scanned out</p>
          {t.status === "departed" && <form action={parkArrive.bind(null, t.id)} className="mt-2"><button className="btn btn-mint w-full">Mark arrived</button></form>}
        </div>
      ))}
      <Pagination total={trips.length} page={paging.page} size={paging.size} />
    </AppShell>
  );
}
