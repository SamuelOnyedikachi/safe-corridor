import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq, gt, and } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { canUseApp } from "@/lib/apps";
import { WrongRole } from "@/components/app/WrongRole";
import { hmac, ticketToken } from "@/lib/crypto";
import { getPassengerSession } from "@/lib/directory";
import { bookableTrips } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";
import { AppShell, appMetadata, Badge, Card, EmergencyLine, Empty, ProfileCard, RouteLine, SettingsList, SettingsRow, SignOutButton, ThemeToggle, tripTone } from "@/components/app/AppShell";
import { AppChrome } from "@/components/app/AppChrome";
import { NavIcon } from "@/components/nav/Icon";
import { Sos } from "@/app/ticket/[id]/Sos";
import { PaxLogout } from "@/app/my-travels/TravelForm";
import { appSignOut } from "../actions";
import { aiFlags } from "@/lib/ai/config";
import { Assistant } from "@/components/ai/Assistant";
import { ReportProblem } from "@/components/ai/ReportProblem";
import { getSettings } from "@/lib/settings";
import { PrivateTab } from "./PrivateTab";
import { PrivateLive } from "./PrivateLive";
import { activePrivateTrip } from "@/lib/privateTrips";
import { JoinCards } from "@/components/joins/JoinCards";

export const dynamic = "force-dynamic";
export const metadata = appMetadata("passenger");
const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

/** Passenger app: tickets found by the signed-in phone (account phone or phone-code session), booking, and SOS for a trip under way. */
export default async function PassengerApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const raw = await getActiveViewer();
  const v = raw && canUseApp(raw, "passenger") ? raw : null;
  if (raw && !v) { const { WrongRole } = await import("@/components/app/WrongRole"); return <WrongRole v={raw} attempted="passenger" />; }
  const sess = v ? null : await getPassengerSession();
  const phoneHash = v?.user.phone ? hmac(v.user.phone, "phone") : sess?.phoneHash ?? null;
  if (!v && !sess) redirect("/app?next=/app/passenger");
  const sp = await searchParams;
  const tab = sp.tab ?? "tickets";
  const paging = await pagingFor(v, sp);
  const ai = await aiFlags("assistant", "triage", "voice", "ticketSnap");
  const priv = (await getSettings()).privateTripsEnabled;
  const helpTabs: [string, string][] = [...(priv ? [["drive", "My car"] as [string, string]] : []), ...(ai.assistant || ai.triage ? [["help", "Help"] as [string, string]] : [])];
  const tickets = phoneHash ? await db.select({ p: schema.passengers, t: schema.trips, r: schema.routes, op: schema.tenants.name }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId))
    .where(and(eq(schema.passengers.phoneHash, phoneHash), gt(schema.trips.scheduledAt, new Date(Date.now() - 14 * 86_400_000)))).orderBy(desc(schema.trips.scheduledAt)).limit(200) : [];
  const live = tickets.filter((x) => x.t.status === "departed");
  if (tab === "book") {
    const trips = (await bookableTrips(200)).filter((t) => t.fareKobo && t.free > 0);
    return (
      <AppChrome extraTabs={helpTabs} slug="passenger" tab="book" title="Book a seat">
        {trips.length === 0 && <Empty icon="CalendarPlus" title="Nothing to book yet">No departures are open for booking. Check again later.</Empty>}
        {pageSlice(trips, paging).map((t) => (
          <Link key={t.id} href={`/book/${t.id}`} className="card sc-lift group block p-4" data-testid="pax-book-trip">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><RouteLine className="font-semibold" from={t.origin} to={t.destination} /><p className="mt-1 text-xs text-snow/55">{when(t.scheduledAt)} WAT · {t.operator}</p></div>
              <div className="shrink-0 text-right"><p className="font-semibold tabular">{formatNaira(t.fareKobo)}</p><p className="mt-1 text-xs text-snow/50">{t.free} seats free</p></div>
            </div>
          </Link>
        ))}
        <Pagination total={trips.length} page={paging.page} size={paging.size} />
      </AppChrome>
    );
  }
  if (tab === "drive" && priv) {
    return (
      <AppChrome extraTabs={helpTabs} slug="passenger" tab="drive" title="Private trip">
        {phoneHash ? <PrivateTab phoneHash={phoneHash} paging={await pagingFor(v, sp, "private")} /> : <Empty icon="CarFront" title="Add your phone number">Add a phone number to your account to travel privately.</Empty>}
      </AppChrome>
    );
  }
  if (tab === "sos") {
    const mine = priv && phoneHash ? await activePrivateTrip(phoneHash) : null;
    return (
      <AppChrome extraTabs={helpTabs} slug="passenger" tab="sos" title="Emergency">
        {mine && <Card icon="CarFront" title="Your car" hint={`${mine.p.originLabel} → ${mine.p.destLabel}`}><PrivateLive tripId={mine.t.id} code={mine.t.code} dueCheckin={false} shared={!!mine.p.shareTokenHash} hasNok={false} /></Card>}
        {live.length === 0 && mine ? null : live.length === 0 ? <Empty icon="Siren" title="SOS opens when your trip departs">SOS appears on your ticket once the bus leaves. Emergency now? Call 112.</Empty> : live.map(({ p, t, r }) => (
          <Card key={p.id} icon="Ticket" title={t.code} hint={`Seat ${p.seatNo}`} right={<Badge tone="ok" dot>On the road</Badge>}>
            <RouteLine className="mb-4 text-sm text-snow/70" from={r.origin} to={r.destination} />
            <Sos pid={p.id} t={ticketToken(p.id)} live />
          </Card>
        ))}
        <EmergencyLine />
      </AppChrome>
    );
  }
  if (tab === "help" && helpTabs.length) {
    return (
      <AppChrome extraTabs={helpTabs} slug="passenger" tab="help" title="Help">
        {ai.assistant ? <Card icon="Sparkles" title="Assistant"><Assistant voice={ai.voice} /></Card> : (
          <Card icon="Flag" title="Report a problem"><ReportProblem voice={ai.voice} /></Card>
        )}
        <EmergencyLine extra=". For danger on a trip under way use the SOS tab." />
      </AppChrome>
    );
  }
  if (tab === "me") {
    return (
      <AppChrome extraTabs={helpTabs} slug="passenger" tab="me" title="Me">
        <ProfileCard slug="passenger" name={v?.user.displayName ?? "Passenger"} detail={v ? v.user.email ?? v.user.username : "Signed in with a phone code"} />
        <SettingsList>
          {v && <SettingsRow icon="CarFront" title="Get a ride" detail="Nearby Safe Corridor drivers" href="/ride" />}
          {v && <SettingsRow icon="Route" title="My rides" detail="Rides you took, and left items" href="/rides" />}
          <SettingsRow icon="Plus" title="Add a journey" detail="One a park did not register" href="/my-travels" />
          <ThemeToggle variant="row" />
        </SettingsList>
        {v ? <form action={appSignOut.bind(null, "passenger")}><SignOutButton /></form> : <PaxLogout full />}
      </AppChrome>
    );
  }
  return (
    <AppChrome extraTabs={helpTabs} slug="passenger" tab="tickets" title="My tickets" badge={{ sos: live.length }}>
      {!phoneHash && <Empty icon="Ticket" title="Add your phone number">Tickets are found by the phone number on your booking.</Empty>}
      {v && <JoinCards />}
      {ai.ticketSnap && (
        <Link href="/my-travels" className="card sc-lift flex items-center gap-3 p-3.5" data-ai="snap-link">
          <NavIcon name="Sparkles" tint="amber" />
          <span className="min-w-0 flex-1"><b className="block text-sm">Snap a paper ticket</b><span className="block text-xs text-snow/55">Add a journey from a photo of your ticket</span></span>
          <NavIcon name="ChevronRight" size="sm" className="!bg-transparent text-snow/35" />
        </Link>
      )}
      {phoneHash && tickets.length === 0 && <Empty icon="Ticket" title="No tickets yet">Tickets from the last two weeks appear here.</Empty>}
      {(() => {
        // Arrival screen: a trip that just arrived (or is nearly there) offers a ride on from the arrival park.
        const hit = tickets.find(({ t }) => (t.status === "arrived" && t.arrivedAt && Date.now() - t.arrivedAt.getTime() < 6 * 3_600_000) || (t.status === "departed" && (t.progress ?? 0) >= 0.9));
        const end = hit ? (hit.r.path as [number, number][]).at(-1) : null;
        if (!hit || !end || !v) return null;
        return (
          <Link href={`/ride?from=${end[0]},${end[1]}&fromLabel=${encodeURIComponent(hit.r.destination)}`} className="card sc-lift flex items-center gap-3 p-3.5" data-testid="arrival-ride">
            <NavIcon name="CarFront" tint="mint" />
            <span className="min-w-0 flex-1"><b className="block text-sm">Get a ride from {hit.r.destination}</b><span className="block text-xs text-snow/55">Nearby Safe Corridor drivers</span></span>
            <NavIcon name="ChevronRight" size="sm" className="!bg-transparent text-snow/35" />
          </Link>
        );
      })()}
      {pageSlice(tickets, paging).map(({ p, t, r, op }) => {
        const st = tripTone(t.status);
        return (
          <Link key={p.id} href={`/ticket/${p.id}?t=${ticketToken(p.id)}`} className="card sc-lift block overflow-hidden" data-testid="pax-ticket">
            <div className="flex items-stretch">
              <div className="min-w-0 flex-1 p-4">
                <div className="flex items-center gap-2"><p className="truncate text-xs font-medium text-snow/50">{op}</p><Badge tone={st.tone} dot={t.status === "departed"} className="ml-auto">{st.label}</Badge></div>
                <p className="mt-1.5 text-lg font-semibold tabular leading-tight">{t.code}</p>
                <RouteLine className="mt-0.5 text-sm text-snow/75" from={r.origin} to={r.destination} />
              </div>
              <div className="flex w-20 shrink-0 flex-col items-center justify-center border-l border-dashed border-fg/15 bg-fg/[0.03]"><p className="text-[10px] font-semibold uppercase tracking-[.08em] text-snow/45">Seat</p><p className="text-3xl font-semibold tabular leading-none">{p.seatNo}</p></div>
            </div>
            <p className="flex items-center gap-1.5 border-t border-fg/[0.06] px-4 py-2.5 text-xs text-snow/55"><NavIcon name="Clock" size="sm" className="!h-4 !w-4 !bg-transparent" />{when(t.scheduledAt)} WAT{p.boardedAt ? " · boarded" : ""}{p.disembarkedAt ? " · arrived" : ""}</p>
          </Link>
        );
      })}
      <Pagination total={tickets.length} page={paging.page} size={paging.size} />
    </AppChrome>
  );
}
