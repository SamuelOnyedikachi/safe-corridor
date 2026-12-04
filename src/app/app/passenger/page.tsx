import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq, gt, and } from "drizzle-orm";
import { db, schema } from "@/db";
import { getActiveViewer } from "@/lib/guard";
import { hmac, ticketToken } from "@/lib/crypto";
import { getPassengerSession } from "@/lib/directory";
import { bookableTrips } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";
import { AppShell, appMetadata, Card, Empty } from "@/components/app/AppShell";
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

export const dynamic = "force-dynamic";
export const metadata = appMetadata("passenger");
const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

/** Passenger app: tickets found by the signed-in phone (account phone or phone-code session), booking, and SOS for a trip under way. */
export default async function PassengerApp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await getActiveViewer();
  const sess = v ? null : await getPassengerSession();
  const phoneHash = v?.user.phone ? hmac(v.user.phone, "phone") : sess?.phoneHash ?? null;
  if (!v && !sess) redirect("/app/passenger/login");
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
      <AppShell extraTabs={helpTabs} slug="passenger" tab="book" title="Book a seat">
        {trips.length === 0 && <Empty>No departures open for booking.</Empty>}
        {pageSlice(trips, paging).map((t) => (
          <Link key={t.id} href={`/book/${t.id}`} className="block rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10">
            <div className="flex justify-between"><b>{t.origin} → {t.destination}</b><span className="tabular">{formatNaira(t.fareKobo)}</span></div>
            <p className="text-xs text-snow/50">{when(t.scheduledAt)} WAT · {t.operator} · {t.free} seats free</p>
          </Link>
        ))}
        <Pagination total={trips.length} page={paging.page} size={paging.size} />
      </AppShell>
    );
  }
  if (tab === "drive" && priv) {
    return (
      <AppShell extraTabs={helpTabs} slug="passenger" tab="drive" title="Private trip">
        {phoneHash ? <PrivateTab phoneHash={phoneHash} paging={await pagingFor(v, sp, "private")} /> : <Empty>Add a phone number to your account to travel privately.</Empty>}
      </AppShell>
    );
  }
  if (tab === "sos") {
    const mine = priv && phoneHash ? await activePrivateTrip(phoneHash) : null;
    return (
      <AppShell extraTabs={helpTabs} slug="passenger" tab="sos" title="Emergency">
        {mine && <Card><p className="mb-3 text-sm text-snow/70">Your car · {mine.p.originLabel} → {mine.p.destLabel}</p><PrivateLive tripId={mine.t.id} code={mine.t.code} dueCheckin={false} shared={!!mine.p.shareTokenHash} hasNok={false} /></Card>}
        {live.length === 0 && mine ? null : live.length === 0 ? <Empty>SOS works on a trip that has departed. Emergency: 112.</Empty> : live.map(({ p, t, r }) => (
          <Card key={p.id}><p className="mb-3 text-sm text-snow/70">{t.code} · {r.origin} → {r.destination} · seat {p.seatNo}</p><div className="rounded-xl bg-night p-3 text-snow"><Sos pid={p.id} t={ticketToken(p.id)} live /></div></Card>
        ))}
        <Card><p className="text-sm">Emergency <b>112</b> · FRSC <b>122</b></p></Card>
      </AppShell>
    );
  }
  if (tab === "help" && helpTabs.length) {
    return (
      <AppShell extraTabs={helpTabs} slug="passenger" tab="help" title="Help">
        {ai.assistant ? <Card><Assistant voice={ai.voice} /></Card> : (
          <Card><p className="mb-2 text-sm font-semibold">Report a problem</p><ReportProblem voice={ai.voice} /></Card>
        )}
        <Card><p className="text-sm">Emergency <b>112</b> · FRSC <b>122</b>. For danger on a trip under way use the SOS tab.</p></Card>
      </AppShell>
    );
  }
  if (tab === "me") {
    return (
      <AppShell extraTabs={helpTabs} slug="passenger" tab="me" title="Me">
        <Card><p className="text-lg font-semibold">{v?.user.displayName ?? "Passenger"}</p><p className="text-sm text-snow/55">{v ? v.user.email ?? v.user.username : "Signed in with a phone code"}</p></Card>
        <Link href="/my-travels" className="btn btn-ghost w-full">Add a journey a park did not register</Link>
        {v ? <form action={appSignOut.bind(null, "passenger")}><button className="btn btn-ghost w-full">Sign out</button></form> : <PaxLogout />}
      </AppShell>
    );
  }
  return (
    <AppShell extraTabs={helpTabs} slug="passenger" tab="tickets" title="My tickets" badge={{ sos: live.length }}>
      {!phoneHash && <Empty>Add a phone number to see tickets.</Empty>}
      {ai.ticketSnap && <Link href="/my-travels" className="block rounded-2xl bg-amber/10 p-4 text-sm ring-1 ring-amber/30" data-ai="snap-link"><b>✦ Snap a paper ticket</b></Link>}
      {phoneHash && tickets.length === 0 && <Empty>No tickets in the last two weeks.</Empty>}
      {pageSlice(tickets, paging).map(({ p, t, r, op }) => (
        <Link key={p.id} href={`/ticket/${p.id}?t=${ticketToken(p.id)}`} className="block overflow-hidden rounded-2xl bg-fg/[0.04] ring-1 ring-fg/10" data-testid="pax-ticket">
          <div className="flex items-center justify-between p-4"><div><p className="text-xs text-snow/50">{op}</p><b className="tabular">{t.code}</b><p className="text-sm">{r.origin} → {r.destination}</p></div><div className="text-right"><p className="text-xs text-snow/50">Seat</p><p className="text-2xl font-semibold tabular">{p.seatNo}</p></div></div>
          <p className="border-t border-fg/5 px-4 py-2 text-xs text-snow/55">{when(t.scheduledAt)} WAT · <span className="capitalize">{t.status}</span>{p.boardedAt ? " · boarded" : ""}{p.disembarkedAt ? " · arrived" : ""}</p>
        </Link>
      ))}
      <Pagination total={tickets.length} page={paging.page} size={paging.size} />
    </AppShell>
  );
}
