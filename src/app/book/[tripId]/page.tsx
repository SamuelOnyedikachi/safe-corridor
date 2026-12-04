import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Logo } from "@/components/Logo";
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
    <main className="mx-auto max-w-xl space-y-5 p-6">
      <Logo />
      <section className="card p-5">
        <h1 className="text-lg font-semibold">{x.r.origin} → {x.r.destination}</h1>
        <p className="mt-1 text-sm text-snow/60">{when} WAT · {x.op} · {x.v.seats} seats · fare {formatNaira(fare)}</p>
        {!open || !fare ? <p className="mt-4 text-sm text-alert">This trip is not open for online booking. Buy at the park.</p> : (
          <div className="mt-4"><BookForm tripId={tripId} seats={x.v.seats} taken={taken} holdMinutes={s.holdMinutes} /></div>
        )}
      </section>
    </main>
  );
}
