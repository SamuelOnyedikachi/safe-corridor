import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { bookableTrips } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Book a seat" };
const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function BookPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const paging = await pagingFor(null, await searchParams);
  const trips = (await bookableTrips()).filter((t) => t.fareKobo);
  return (
    <main className="mx-auto max-w-2xl space-y-5 p-6">
      <Logo />
      <section className="card p-5">
        <h1 className="text-lg font-semibold">Book a seat</h1>
      </section>
      <ul className="space-y-2">
        {pageSlice(trips, paging).map((t) => (
          <li key={t.id} className="card flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.origin} → {t.destination}</p>
              <p className="text-sm text-snow/60">{when(t.scheduledAt)} WAT · {t.operator} · {t.code}</p>
            </div>
            <div className="text-right"><p className="font-semibold tabular">{formatNaira(t.fareKobo)}</p><p className="text-xs text-snow/50">{t.free} of {t.seats} seats free</p></div>
            <Link href={`/book/${t.id}`} className={`btn btn-mint ${t.free ? "" : "pointer-events-none opacity-40"}`}>Choose seat</Link>
          </li>
        ))}
        {trips.length === 0 && <li className="card p-6 text-center text-snow/50">No departures open for booking.</li>}
      </ul>
      <Pagination total={trips.length} page={paging.page} size={paging.size} />
    </main>
  );
}
