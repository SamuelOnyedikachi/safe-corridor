import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db, schema } from "@/db";
import { checkTicketToken, decrypt } from "@/lib/crypto";
import { ensureFamilyLink } from "@/lib/familyLinks";
import { Logo } from "@/components/Logo";
import { Sos } from "./Sos";
import { ThemeToggle } from "@/components/app/AppClient";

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
  const family = await ensureFamilyLink(row.trip.id, row.p.id);
  const statusUrl = family.url;
  const qr = await QRCode.toDataURL(statusUrl, { margin: 1, width: 220, color: { dark: "#0B1426", light: "#FFFFFF" } });
  const boardQr = await QRCode.toDataURL(`${process.env.APP_URL ?? ""}/ticket/${id}?t=${t}`, { margin: 1, width: 220, color: { dark: "#0B1426", light: "#FFFFFF" } });
  const st = row.trip.status;
  return (
    <main className="sc-app sc-app-bg min-h-screen px-4 pb-10 pt-5">
      <div className="mx-auto max-w-sm">
        <div className="flex items-center justify-between"><Logo /><ThemeToggle /></div>
        <div className="card mt-5 overflow-hidden" data-testid="ticket-card">
          <div className="relative overflow-hidden bg-[linear-gradient(135deg,#0E1B33,#122a3f)] p-5 text-white">
            <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-[#3DDC97]/15 blur-2xl" aria-hidden />
            <div className="flex items-center justify-between gap-2"><p className="truncate text-[11px] font-semibold uppercase tracking-[.08em] text-white/60">{row.tenant}</p>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold ring-1 ring-white/15">{st === "departed" ? <><span className="h-1.5 w-1.5 rounded-full bg-[#3DDC97]" />On the road</> : st.charAt(0).toUpperCase() + st.slice(1).replace(/_/g, " ")}</span></div>
            <h1 className="mt-2 text-3xl font-semibold tabular">{row.trip.code}</h1>
            <p className="mt-0.5 text-sm text-white/75">{row.r.origin} <span className="text-white/40">→</span> {row.r.destination}</p>
          </div>
          <div className="relative grid grid-cols-3 border-b border-dashed border-fg/15 text-center text-sm">
            <span className="absolute -left-2.5 -bottom-2.5 h-5 w-5 rounded-full bg-[var(--color-night)]" aria-hidden /><span className="absolute -right-2.5 -bottom-2.5 h-5 w-5 rounded-full bg-[var(--color-night)]" aria-hidden />
            <div className="p-3.5"><p className="label">Seat</p><b className="text-2xl tabular">{row.p.seatNo}</b></div>
            <div className="col-span-2 border-l border-fg/[0.06] p-3.5"><p className="label">Departs</p><b>{fmt(row.trip.scheduledAt)}</b></div>
          </div>
          <div className="border-b border-fg/[0.06] p-5 text-center" data-testid="boarding-qr">
            <p className="label">Boarding pass: show to the clerk</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={boardQr} alt="Boarding QR code" className="mx-auto mt-3 h-48 w-48 rounded-xl bg-white p-2 ring-1 ring-fg/10" />
            <p className="mt-2 text-xs text-snow/55">{row.p.boardedAt ? "Boarded" : "Not boarded yet"}{row.p.disembarkedAt ? " · arrived and scanned out" : ""} · <a className="font-medium text-mint underline-offset-2 hover:underline" href={`/ticket/${id}/print?t=${t}`}>Print</a></p>
          </div>
          <div className="border-b border-fg/[0.06] p-5"><Sos pid={id} t={t} live={st === "departed"} /></div>
          <div className="flex items-center gap-4 p-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="QR code for the family safety link" className="h-24 w-24 shrink-0 rounded-lg bg-white p-1.5 ring-1 ring-fg/10" />
            <div className="min-w-0"><p className="font-semibold">{decrypt(row.p.nameEnc).split(" ")[0]}</p><p className="mt-1 text-xs text-snow/60">Family scan: live safety link for this vehicle only.</p></div>
          </div>
          <p className="border-t border-fg/[0.06] px-5 py-4 text-center text-xs text-snow/50">{row.phone ? `Operator line ${row.phone} · ` : ""}Emergency 112 · FRSC 122</p>
        </div>
      </div>
    </main>
  );
}
