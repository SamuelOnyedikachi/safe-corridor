import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";
import { bookableTrips } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Book a seat" };
const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function BookPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const paging = await pagingFor(null, await searchParams);
  const trips = (await bookableTrips()).filter((t) => t.fareKobo);
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 pb-10 pt-5">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="flex items-center justify-between"><Link href="/" aria-label="Safe Corridor home"><Logo /></Link><ThemeToggle /></header>
        <section className="card flex items-center gap-3 p-5">
          <NavIcon name="CalendarPlus" size="lg" tint="mint" />
          <div><h1 className="text-lg font-semibold leading-tight">Book a seat</h1><p className="text-xs text-snow/50">Pick a departure, then choose your seat.</p></div>
        </section>
        <ul className="space-y-2.5">
          {pageSlice(trips, paging).map((t) => (
            <li key={t.id} className="card p-4">
              <div className="flex items-start gap-3">
                <NavIcon name="BusFront" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-semibold"><span className="truncate">{t.origin}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-mint" aria-hidden /><span className="truncate">{t.destination}</span></p>
                  <p className="mt-0.5 text-xs text-snow/55">{when(t.scheduledAt)} WAT · {t.operator} · <span className="font-mono">{t.code}</span></p>
                </div>
                <p className="shrink-0 text-right font-semibold tabular">{formatNaira(t.fareKobo)}</p>
              </div>
              <div className="mt-3 flex items-center gap-3">
                <div className="min-w-0 flex-1"><div className="h-1.5 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-mint/70" style={{ width: `${t.seats ? Math.round(((t.seats - t.free) / t.seats) * 100) : 0}%` }} /></div><p className="mt-1 text-[11px] text-snow/50">{t.free} of {t.seats} seats free</p></div>
                <Link href={`/book/${t.id}`} className={`btn btn-primary btn-sm !min-h-10 px-4 ${t.free ? "" : "pointer-events-none opacity-40"}`}>Choose seat</Link>
              </div>
            </li>
          ))}
          {trips.length === 0 && <li className="card p-8 text-center text-snow/55"><span className="mx-auto mb-3 flex w-fit"><NavIcon name="CalendarPlus" size="lg" /></span>No departures open for booking.</li>}
        </ul>
        <Pagination total={trips.length} page={paging.page} size={paging.size} />
      </div>
    </main>
  );
}
