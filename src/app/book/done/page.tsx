import Link from "next/link";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";
import { checkReturn } from "@/lib/bookings";
import { formatNaira } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Booking" };

export default async function Done({ searchParams }: { searchParams: Promise<{ reference?: string; declined?: string; trxref?: string; paymentReference?: string }> }) {
  const q = await searchParams;
  const ref = q.reference ?? q.trxref ?? q.paymentReference ?? "";
  const r = /^SCB-[0-9A-F]{10}$/.test(ref) ? await checkReturn(ref) : null;
  const b = r?.booking;
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 pb-10 pt-5">
      <div className="mx-auto max-w-sm space-y-5">
        <header className="flex items-center justify-between"><Link href="/" aria-label="Safe Corridor home"><Logo /></Link><ThemeToggle /></header>
        <section className="card space-y-3 p-6 text-center" data-testid="booking-result">
          {!b ? <><span className="mx-auto flex w-fit"><NavIcon name="Search" size="lg" /></span><p>Booking not found.</p></> : b.status === "paid" && r?.ticketUrl ? (
            <>
              <span className="mx-auto flex w-fit"><NavIcon name="BadgeCheck" size="lg" tint="mint" /></span>
              <p className="pill mx-auto w-fit bg-mint/15 text-mint">Paid</p>
              <h1 className="text-xl font-semibold">Seat {b.seatNo} is yours</h1>
              <p className="text-sm text-snow/60">{formatNaira(b.amountKobo)} · {b.reference}. Show this ticket to the clerk.</p>
              <Link href={r.ticketUrl} className="btn btn-primary btn-lg w-full">Open my ticket</Link>
            </>
          ) : b.status === "refund_due" ? (
            <><span className="mx-auto flex w-fit"><NavIcon name="CircleAlert" size="lg" tint="amber" /></span><h1 className="text-lg font-semibold">Seat no longer available</h1><p className="text-sm text-snow/60">Refund pending. Reference {b.reference}.</p></>
          ) : q.declined ? (
            <><span className="mx-auto flex w-fit"><NavIcon name="CircleAlert" size="lg" tint="alert" /></span><h1 className="text-lg font-semibold">Payment declined</h1><Link className="btn btn-primary w-full" href={`/book/${b.tripId}`}>Try again</Link></>
          ) : (
            <><span className="mx-auto flex w-fit"><NavIcon name="Clock" size="lg" tint="sky" /></span><h1 className="text-lg font-semibold">Waiting for payment confirmation</h1><p className="text-sm text-snow/60">Reference {b.reference}.</p><meta httpEquiv="refresh" content="5" /></>
          )}
        </section>
      </div>
    </main>
  );
}
