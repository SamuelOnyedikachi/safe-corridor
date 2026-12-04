import Link from "next/link";
import { Logo } from "@/components/Logo";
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
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <Logo />
      <section className="card space-y-3 p-5 text-center" data-testid="booking-result">
        {!b ? <p>Booking not found.</p> : b.status === "paid" && r?.ticketUrl ? (
          <>
            <p className="pill mx-auto w-fit bg-safe/15 text-safe">Paid</p>
            <h1 className="text-lg font-semibold">Seat {b.seatNo} is yours</h1>
            <p className="text-sm text-snow/60">{formatNaira(b.amountKobo)} · {b.reference}. Show this ticket (or its QR code) to the clerk at the park.</p>
            <Link href={r.ticketUrl} className="btn btn-mint w-full">Open my ticket</Link>
          </>
        ) : b.status === "refund_due" ? (
          <><h1 className="text-lg font-semibold">Seat no longer available</h1><p className="text-sm text-snow/60">Your payment is marked for refund. Reference {b.reference}.</p></>
        ) : q.declined ? (
          <><h1 className="text-lg font-semibold">Payment declined</h1><p className="text-sm text-snow/60">Your seat stays held until the hold runs out. <Link className="underline" href={`/book/${b.tripId}`}>Try again</Link>.</p></>
        ) : (
          <><h1 className="text-lg font-semibold">Waiting for payment confirmation</h1><p className="text-sm text-snow/60">This page updates when the payment provider confirms. Reference {b.reference}.</p><meta httpEquiv="refresh" content="5" /></>
        )}
      </section>
    </main>
  );
}
