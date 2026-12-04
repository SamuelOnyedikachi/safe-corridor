import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { tenantIdsWith, isClerkFor } from "@/lib/permissions";
import { boardingView } from "@/lib/boardingView";
import { takenSeats } from "@/lib/bookings";
import { AppShell, appMetadata, Card, Empty } from "@/components/app/AppShell";
import { Scanner } from "@/components/app/Scanner";
import { AddPassenger, PaxList, TripControls } from "@/app/park/trips/[id]/Boarding";
import { appSignOut, scanBoard } from "../actions";
import { aiFlags } from "@/lib/ai/config";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("agent");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function AgentApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await getActiveViewer();
  if (!v || !canUseApp(v, "agent")) redirect("/app/agent/login");
  const sp = await searchParams;
  const paging = await pagingFor(v, sp);
  const tab = sp.tab ?? "trips";
  if (tab === "scan") {
    return <AppShell slug="agent" tab="scan" title="Scan to board"><Card><Scanner action={scanBoard} label="Scan ticket" /></Card></AppShell>;
  }
  if (tab === "me") {
    return (
      <AppShell slug="agent" tab="me" title="Me">
        <Card><p className="text-lg font-semibold">{v.user.displayName}</p><p className="text-sm text-snow/55">{v.memberships.map((m) => m.tenantName).filter((x, i, a) => a.indexOf(x) === i).join(", ")}</p></Card>
        <Link href="/park" className="btn btn-ghost w-full">Open the full park desk</Link>
        <form action={appSignOut.bind(null, "agent")}><button className="btn btn-ghost w-full">Sign out</button></form>
      </AppShell>
    );
  }
  if (sp.trip && /^[0-9a-f-]{36}$/.test(sp.trip)) {
    const b = await boardingView(sp.trip);
    if (!b || !isClerkFor(v, b.t.tenantId)) redirect("/app/agent");
    const taken = await takenSeats(sp.trip);
    const ai = await aiFlags("ticketSnap", "idSnap");
    return (
      <AppShell slug="agent" tab="trips" title={`${b.t.code} · ${b.r.origin} → ${b.r.destination}`}>
        <Link href="/app/agent" className="text-sm text-snow/60">← Trips</Link>
        <Card>
          <p className="text-sm text-snow/60">{b.veh.plate} · {b.pax.length}/{b.veh.seats} seats · driver {b.driver ?? "not assigned"} · <span className="capitalize">{b.t.status}</span></p>
          <p className="mt-1 text-xs text-snow/45">Minimum verification L{b.minL}{b.required.length ? ` · required: ${b.required.join(", ")}` : " · no checks required"}</p>
          {b.t.manifestClosedAt && <p className="mt-1 text-xs text-snow/60">Manifest sealed · SHA-256 {b.t.manifestSha256?.slice(0, 12)}…</p>}
          <div className="mt-3 rounded-xl bg-night p-3 text-snow"><TripControls tripId={b.t.id} status={b.t.status} /></div>
        </Card>
        {b.open && <section className="rounded-2xl bg-night p-4 text-snow"><h2 className="mb-3 font-semibold">Add passenger</h2><AddPassenger tripId={b.t.id} seats={b.veh.seats} taken={taken} modes={b.modes} ai={{ ticket: ai.ticketSnap, id: ai.idSnap }} /></section>}
        <section className="rounded-2xl bg-night p-2 text-snow"><PaxList rows={b.rows} open={b.open} modes={b.modes} /></section>
      </AppShell>
    );
  }
  const tenants = v.isSuperAdmin ? null : tenantIdsWith(v, ["park_clerk", "owner_admin"]);
  const trips = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, seats: schema.vehicles.seats, n: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id})` })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(inArray(schema.trips.status, ["scheduled", "boarding", "departed"]), gt(schema.trips.scheduledAt, new Date(Date.now() - 18 * 3_600_000)), tenants ? inArray(schema.trips.tenantId, tenants.length ? tenants : ["00000000-0000-0000-0000-000000000000"]) : undefined))
    .orderBy(asc(schema.trips.scheduledAt)).limit(300);
  return (
    <AppShell slug="agent" tab="trips" title="Today's trips">
      {trips.length === 0 && <Empty>No trips boarding.</Empty>}
      {pageSlice(trips, paging).map(({ t, r, plate, seats, n }) => (
        <Link key={t.id} href={`/app/agent?trip=${t.id}`} className="block rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10" data-testid="agent-trip">
          <div className="flex items-center justify-between"><b className="tabular">{t.code}</b><span className={`pill capitalize ${t.status === "boarding" ? "bg-safe/20 text-safe" : "bg-slate2"}`}>{t.status}</span></div>
          <p className="mt-1 text-sm">{r.origin} → {r.destination}</p>
          <p className="text-xs text-snow/50">{hhmm(t.scheduledAt)} WAT · {plate} · {n}/{seats} seats</p>
        </Link>
      ))}
      <Pagination total={trips.length} page={paging.page} size={paging.size} />
    </AppShell>
  );
}
