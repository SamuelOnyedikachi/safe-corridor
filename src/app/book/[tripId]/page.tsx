import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import Link from "next/link";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";
import { takenSeats } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";
import { getSettings } from "@/lib/settings";
import { BookForm } from "./BookForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a seat" };

export default async function BookTrip({ params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(tripId)) notFound();
  const [x] = await db.select({ t: schema.trips, r: schema.routes, v: schema.vehicles, op: schema.tenants.name }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.trips.id, tripId));
  if (!x) notFound();
  const open = ["scheduled", "boarding"].includes(x.t.status) && !x.t.manifestClosedAt;
  const fare = x.t.fareKobo ?? x.r.fareKobo;
  const [taken, s] = await Promise.all([takenSeats(tripId), getSettings()]);
  const when = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(x.t.scheduledAt);
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 pb-10 pt-5">
      <div className="mx-auto max-w-xl space-y-4">
        <header className="flex items-center justify-between gap-3"><Link href="/book" className="inline-flex items-center gap-1.5 text-sm text-snow/65 hover:text-snow" data-testid="book-back"><ChevronLeft className="h-4 w-4" aria-hidden />All departures</Link><span className="flex items-center gap-2"><Logo compactOnMobile /><ThemeToggle /></span></header>
        <section className="card overflow-hidden !p-0">
          <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-5 text-[#F4F6F8]">
            <div className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-mint/15 blur-3xl" aria-hidden />
            <p className="text-xs font-semibold uppercase tracking-[.1em] text-white/55">{x.op}</p>
            <h1 className="mt-2 flex items-center gap-2 text-xl font-semibold"><span className="truncate">{x.r.origin}</span><ArrowRight className="h-4 w-4 shrink-0 text-mint" aria-hidden /><span className="truncate">{x.r.destination}</span></h1>
            <p className="mt-1 text-sm text-white/65">{when} WAT</p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs"><span className="rounded-full bg-white/10 px-2.5 py-1">{x.v.seats} seats</span><span className="rounded-full bg-mint/20 px-2.5 py-1 font-semibold text-mint">Fare {formatNaira(fare)}</span></div>
          </div>
          <div className="p-5">
            {!open || !fare ? <p className="rounded-xl bg-alert/10 p-3 text-sm text-alert ring-1 ring-alert/25">Not open for online booking.</p> : (
              <BookForm tripId={tripId} seats={x.v.seats} taken={taken} holdMinutes={s.holdMinutes} />
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
