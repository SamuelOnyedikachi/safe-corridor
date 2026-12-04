import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db, schema } from "@/db";
import { checkTicketToken, decrypt } from "@/lib/crypto";
import { Logo } from "@/components/Logo";
import { Sos } from "./Sos";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ticket" };
const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params; const { t } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || !t || !checkTicketToken(id, t)) notFound();
  const [row] = await db.select({ p: schema.passengers, trip: schema.trips, r: schema.routes, tenant: schema.tenants.name, phone: schema.tenants.phone }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.passengers.id, id));
  if (!row) notFound();
  const statusUrl = `${process.env.APP_URL ?? ""}/status/${row.trip.code}`;
  const qr = await QRCode.toDataURL(statusUrl, { margin: 1, width: 220, color: { dark: "#0B1426", light: "#FFFFFF" } });
  const boardQr = await QRCode.toDataURL(`${process.env.APP_URL ?? ""}/ticket/${id}?t=${t}`, { margin: 1, width: 220, color: { dark: "#0B1426", light: "#FFFFFF" } });
  return (
    <main className="min-h-screen px-4 py-6">
      <div className="mx-auto max-w-sm">
        <Logo />
        <div className="card mt-5 overflow-hidden">
          <div className="bg-night p-5 text-snow">
            <p className="text-xs uppercase tracking-wider text-snow/50">{row.tenant}</p>
            <h1 className="mt-1 text-2xl font-semibold tabular">{row.trip.code}</h1>
            <p className="text-sm text-snow/70">{row.r.origin} → {row.r.destination}</p>
          </div>
          <div className="grid grid-cols-3 border-b border-dashed border-black/15 text-center text-sm">
            <div className="p-3"><p className="label">Seat</p><b className="text-xl tabular">{row.p.seatNo}</b></div>
            <div className="col-span-2 p-3"><p className="label">Departs</p><b>{fmt(row.trip.scheduledAt)}</b></div>
          </div>
          <div className="border-b border-black/5 p-5 text-center" data-testid="boarding-qr">
            <p className="label">Boarding pass: show to the clerk</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={boardQr} alt="Boarding QR code" className="mx-auto mt-2 h-44 w-44" />
            <p className="mt-1 text-xs text-ink/50">{row.p.boardedAt ? "Boarded" : "Not boarded yet"}{row.p.disembarkedAt ? " · arrived and scanned out" : ""} · <a className="underline" href={`/ticket/${id}/print?t=${t}`}>Print</a></p>
          </div>
          <div className="p-5 text-center">
            <p className="font-semibold">{decrypt(row.p.nameEnc).split(" ")[0]}</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="QR code for trip status" className="mx-auto mt-3 h-44 w-44" />
            <p className="mt-2 text-xs text-ink/60">Family can scan this to see the trip status (town level, 30 min delay).</p>
          </div>
          <div className="border-t border-black/5 p-5"><Sos pid={id} t={t} live={row.trip.status === "departed"} /></div>
          <p className="border-t border-black/5 p-4 text-center text-xs text-ink/50">Operator line {row.phone ?? "—"} · Emergency 112 · FRSC 122</p>
        </div>
      </div>
    </main>
  );
}
