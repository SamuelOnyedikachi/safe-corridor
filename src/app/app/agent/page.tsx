import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { redirect } from "next/navigation";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { WrongRole } from "@/components/app/WrongRole";
import { gateApp } from "@/lib/appGate";
import { tenantIdsWith, isClerkFor } from "@/lib/permissions";
import { boardingView } from "@/lib/boardingView";
import { takenSeats } from "@/lib/bookings";
import { AppShell, appMetadata, Badge, Card, Empty, ProfileCard, RouteLine, RowLink, SettingsList, SettingsRow, SignOutButton, ThemeToggle, tripTone } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import { Scanner } from "@/components/app/Scanner";
import { AddPassenger, PaxList, TripControls } from "@/app/park/trips/[id]/Boarding";
import { SealedPdfLink } from "@/components/manifest/SealedPdfLink";
import { appSignOut, scanBoard } from "../actions";
import { aiFlags } from "@/lib/ai/config";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("agent");
const hhmm = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function AgentApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const gate = await gateApp("agent");
  if (gate.kind === "login") redirect("/app?next=/app/agent");
  if (gate.kind === "wrong") return <WrongRole v={gate.v} attempted="agent" />;
  const v = gate.v;
  const sp = await searchParams;
  const paging = await pagingFor(v, sp);
  const tab = sp.tab ?? "trips";
  if (tab === "scan") {
    return <AppChrome slug="agent" tab="scan" title="Scan to board"><Card icon="ScanLine" title="Scan a ticket" hint="QR code or ticket link"><Scanner action={scanBoard} label="Scan ticket" /></Card></AppChrome>;
  }
  if (tab === "me") {
    return (
      <AppChrome slug="agent" tab="me" title="Me">
        <ProfileCard slug="agent" name={v.user.displayName} detail={v.memberships.map((m) => m.tenantName).filter((x, i, a) => a.indexOf(x) === i).join(", ")} />
        <SettingsList>
          <SettingsRow icon="BusFront" title="Open the full park desk" detail="Schedules, manifests and departures" href="/park" />
          <ThemeToggle variant="row" />
        </SettingsList>
        <form action={appSignOut.bind(null, "agent")}><SignOutButton /></form>
      </AppChrome>
    );
  }
  if (sp.trip && /^[0-9a-f-]{36}$/.test(sp.trip)) {
    const b = await boardingView(sp.trip);
    if (!b || !isClerkFor(v, b.t.tenantId)) redirect("/app/agent");
    const taken = await takenSeats(sp.trip);
    const ai = await aiFlags("ticketSnap", "idSnap");
    return (
      <AppChrome slug="agent" tab="trips" title={`${b.t.code} · ${b.r.origin} → ${b.r.destination}`} back={{ href: "/app/agent", label: "Back to trips" }}>
        <section className="card p-4" data-testid="agent-trip-head">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">{b.veh.plate}</p><p className="mt-0.5 text-xl font-semibold tabular leading-tight">{b.t.code}</p><RouteLine className="mt-0.5 text-sm text-snow/70" from={b.r.origin} to={b.r.destination} /></div>
            <Badge tone={tripTone(b.t.status).tone} dot={b.t.status === "boarding"}>{tripTone(b.t.status).label}</Badge>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-fg/[0.04] px-2 py-2"><p className="text-[10px] font-semibold uppercase tracking-[.06em] text-snow/45">Seats</p><p className="text-sm font-semibold tabular">{b.pax.length}/{b.veh.seats}</p></div>
            <div className="col-span-2 rounded-xl bg-fg/[0.04] px-2 py-2"><p className="text-[10px] font-semibold uppercase tracking-[.06em] text-snow/45">Driver</p><p className="truncate text-sm font-semibold">{b.driver ?? "Not assigned"}</p></div>
          </div>
          <p className="mt-3 text-xs text-snow/50">Minimum verification L{b.minL}{b.required.length ? ` · required: ${b.required.join(", ")}` : " · no checks required"}</p>
          {(b.t.manifestClosedAt || b.t.manifestSha256) && <div className="mt-3"><SealedPdfLink tripId={b.t.id} closed /></div>}
          <div className="mt-4 border-t border-fg/[0.06] pt-4"><TripControls tripId={b.t.id} status={b.t.status} /></div>
        </section>
        {b.open && <Card icon="UserPlus" title="Add passenger"><AddPassenger tripId={b.t.id} seats={b.veh.seats} taken={taken} modes={b.modes} ai={{ ticket: ai.ticketSnap, id: ai.idSnap }} /></Card>}
        <Card icon="Users" title="Passengers" hint={`${b.pax.length} on the manifest`} ><PaxList tripId={b.t.id} views={b.views} rows={b.rows} open={b.open} modes={b.modes} /></Card>
      </AppChrome>
    );
  }
  const tenants = v.isSuperAdmin ? null : tenantIdsWith(v, ["park_clerk", "owner_admin"]);
  const trips = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, seats: schema.vehicles.seats, n: sql<number>`(select count(*)::int from passengers p where p.trip_id = ${schema.trips.id})` })
    .from(schema.trips).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .where(and(inArray(schema.trips.status, ["scheduled", "boarding", "departed"]), gt(schema.trips.scheduledAt, new Date(Date.now() - 18 * 3_600_000)), tenants ? inArray(schema.trips.tenantId, tenants.length ? tenants : ["00000000-0000-0000-0000-000000000000"]) : undefined))
    .orderBy(asc(schema.trips.scheduledAt)).limit(300);
  return (
    <AppChrome slug="agent" tab="trips" title="Today's trips">
      {trips.length === 0 && <Empty icon="ClipboardList" title="No trips boarding">Trips scheduled for today appear here.</Empty>}
      {pageSlice(trips, paging).map(({ t, r, plate, seats, n }) => {
        const st = tripTone(t.status);
        const pct = seats ? Math.round((n / seats) * 100) : 0;
        return (
          <RowLink key={t.id} href={`/app/agent?trip=${t.id}`} testId="agent-trip">
            <div className="flex items-center gap-2"><b className="tabular">{t.code}</b><Badge tone={st.tone} dot={t.status === "boarding"} className="ml-auto">{st.label}</Badge></div>
            <RouteLine className="mt-1 text-sm" from={r.origin} to={r.destination} />
            <div className="mt-2.5 flex items-center gap-3"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-sky" style={{ width: `${pct}%` }} /></div><span className="shrink-0 text-xs text-snow/55 tabular">{n}/{seats} seats</span></div>
            <p className="mt-1.5 text-xs text-snow/50">{hhmm(t.scheduledAt)} WAT · {plate}</p>
          </RowLink>
        );
      })}
      <Pagination total={trips.length} page={paging.page} size={paging.size} />
    </AppChrome>
  );
}
