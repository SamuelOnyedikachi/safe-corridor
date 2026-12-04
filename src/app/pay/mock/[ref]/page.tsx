import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Logo } from "@/components/Logo";
import { formatNaira } from "@/lib/money";
import { providerName } from "@/lib/payments";
import { mockPay } from "@/app/book/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Test payment" };

/** Mock checkout (PAYMENT_PROVIDER=mock): stands in for the Paystack/Monnify hosted page. */
export default async function MockPay({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  if (providerName() !== "mock" || !/^SCB-[0-9A-F]{10}$/.test(ref)) notFound();
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.reference, ref));
  if (!b) notFound();
  return (
    <main className="mx-auto max-w-sm space-y-5 p-6">
      <Logo />
      <section className="card space-y-4 p-5 text-center">
        <p className="pill mx-auto w-fit bg-amber/15 text-amber">Test payment: no money moves</p>
        <h1 className="text-2xl font-semibold tabular">{formatNaira(b.amountKobo)}</h1>
        <p className="text-sm text-snow/60">Booking {b.reference} · seat {b.seatNo}</p>
        {b.status === "held" ? (
          <div className="grid gap-2">
            <form action={mockPay.bind(null, ref, true)}><button className="btn btn-mint w-full">Pay (test)</button></form>
            <form action={mockPay.bind(null, ref, false)}><button className="btn btn-ghost w-full">Decline</button></form>
          </div>
        ) : <p className="text-sm">This booking is {b.status.replace("_", " ")}.</p>}
      </section>
    </main>
  );
}
