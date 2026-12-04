import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db, schema } from "@/db";
import { checkTicketToken, decrypt } from "@/lib/crypto";
import { formatNaira } from "@/lib/money";
import { PrintNow } from "./PrintNow";

export const dynamic = "force-dynamic";
export const metadata = { title: "Print ticket" };

/** Printable ticket sized for 58/80 mm thermal printers (browser print). Raw ESC/POS output is a stub: see src/lib/thermal.ts. */
export default async function PrintTicket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params; const { t } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || !t || !checkTicketToken(id, t)) notFound();
  const [row] = await db.select({ p: schema.passengers, trip: schema.trips, r: schema.routes, tenant: schema.tenants.name, phone: schema.tenants.phone, plate: schema.vehicles.plate }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId)).innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId))
    .innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId)).innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).where(eq(schema.passengers.id, id));
  if (!row) notFound();
  const qr = await QRCode.toDataURL(`${process.env.APP_URL ?? ""}/ticket/${id}?t=${t}`, { margin: 0, width: 180 });
  const when = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(row.trip.scheduledAt);
  return (
    <main className="mx-auto bg-white p-2 font-mono text-[12px] leading-tight text-black" style={{ width: "58mm" }}>
      <style>{`@page { size: 58mm auto; margin: 2mm } body { background: #fff !important } @media print { .noprint { display: none } }`}</style>
      <p className="text-center font-bold">SAFE CORRIDOR</p>
      <p className="text-center">{row.tenant}</p>
      <hr className="my-1 border-dashed border-black" />
      <p>Trip: {row.trip.code}</p>
      <p>{row.r.origin} → {row.r.destination}</p>
      <p>Departs: {when} WAT</p>
      <p>Vehicle: {row.plate}</p>
      <p className="text-[16px] font-bold">Seat {row.p.seatNo}</p>
      <p>Name: {decrypt(row.p.nameEnc)}</p>
      <p>Fare: {formatNaira(row.p.farePaidKobo)} ({row.p.paymentMethod ?? "—"})</p>
      <hr className="my-1 border-dashed border-black" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="Boarding QR" className="mx-auto my-1 h-[40mm] w-[40mm]" />
      <p className="text-center">Emergency 112 · FRSC 122</p>
      <p className="text-center">Operator {row.phone ?? "—"}</p>
      <PrintNow />
    </main>
  );
}
