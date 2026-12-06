import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { redirect } from "next/navigation";
import { and, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { WrongRole } from "@/components/app/WrongRole";
import { gateApp } from "@/lib/appGate";
import { tenantIdsWith } from "@/lib/permissions";
import { AppShell, appMetadata, Badge, Card, Empty, ProfileCard, RouteLine, SettingsList, SignOutButton, ThemeToggle } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import { NavIcon } from "@/components/nav/Icon";
import { Scanner } from "@/components/app/Scanner";
import { AutoRefresh } from "@/components/AutoRefresh";
import { appSignOut, parkArrive, scanOut } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("park");
const hhmm = (d: Date | null) => d ? new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d) : "—";

/** Destination park: vehicles heading here and arrived, passengers scanned out (disembarked). */
export default async function ParkApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const gate = await gateApp("park");
  if (gate.kind === "login") redirect("/app?next=/app/park");
  if (gate.kind === "wrong") return <WrongRole v={gate.v} attempted="park" />;
  const v = gate.v;
  const sp = await searchParams;
  const tab = sp.tab ?? "arrivals";
  const paging = await pagingFor(v, sp);
  if (tab === "scan") return <AppChrome slug="park" tab="scan" title="Scan out"><Card icon="ScanLine" title="Scan passengers out" hint="QR code or ticket link"><Scanner action={scanOut} label="Scan out" /></Card></AppChrome>;
  if (tab === "me") {
    return (
      <AppChrome slug="park" tab="me" title="Me">
        <ProfileCard slug="park" name={v.user.displayName} detail={v.memberships.map((m) => m.tenantName).filter((x, i, a) => a.indexOf(x) === i).join(", ")} />
        <SettingsList><ThemeToggle variant="row" /></SettingsList>
        <form action={appSignOut.bind(null, "park")}><SignOutButton /></form>
      </AppChrome>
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
    <AppChrome slug="park" tab="arrivals" title="Arrivals">
      <AutoRefresh seconds={20} />
      {trips.length === 0 && <Empty icon="BusFront" title="No vehicles on the way">Vehicles heading to your park appear here as they depart.</Empty>}
      {pageSlice(trips, paging).map(({ t, r, plate, op, n, out }) => {
        const arrived = t.status === "arrived";
        const pct = Math.round((t.progress ?? 0) * 100);
        return (
          <section key={t.id} className="card p-4" data-testid="park-trip">
            <div className="flex items-center gap-2"><NavIcon name="BusFront" size="sm" tint={arrived ? "mint" : "amber"} /><b className="tabular">{t.code}</b>
              {arrived ? <Badge tone="ok" className="ml-auto">Arrived {hhmm(t.arrivedAt)}</Badge> : <Badge tone="warn" dot className="ml-auto">On the way · {pct}%</Badge>}</div>
            <RouteLine className="mt-2 text-sm" from={r.origin} to={r.destination} />
            <p className="mt-0.5 text-xs text-snow/50">{plate} · {op}{t.arrivedBy === "geofence" ? " · detected at the park gate" : t.arrivedBy === "staff" ? " · marked by staff" : ""}</p>
            {!arrived && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-amber" style={{ width: `${pct}%` }} /></div>}
            <div className="mt-3 flex items-center gap-3 rounded-xl bg-fg/[0.04] px-3 py-2.5">
              <NavIcon name="Users" size="sm" />
              <div className="min-w-0 flex-1"><div className="h-1.5 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-mint" style={{ width: `${n ? Math.round((out / n) * 100) : 0}%` }} /></div></div>
              <span className="shrink-0 text-xs text-snow/60 tabular">{out}/{n} scanned out</span>
            </div>
            {t.status === "departed" && <form action={parkArrive.bind(null, t.id)} className="mt-3"><button className="btn btn-primary w-full">Mark arrived</button></form>}
          </section>
        );
      })}
      <Pagination total={trips.length} page={paging.page} size={paging.size} />
    </AppChrome>
  );
}
