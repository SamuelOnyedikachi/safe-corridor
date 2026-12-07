import Link from "next/link";
import { getActiveViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";
import { operatorPilotView } from "@/lib/pilot";
import { formatNaira } from "@/lib/money";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";
import { BackButton } from "@/components/ui/BackButton";

export const metadata = { title: "Free operator pilot" };
export const dynamic = "force-dynamic";

export default async function PilotPage() {
  const v = await getActiveViewer();
  const opIds = v ? tenantIdsWith(v, ["owner_admin"]) : [];
  const mine = opIds[0] ? await operatorPilotView(opIds[0]) : null;
  return (
    <main className="sc-app-bg min-h-[100dvh] px-4 py-8">
      <div className="mx-auto max-w-lg">
        <header className="mb-8 flex items-center justify-between"><Logo /><ThemeToggle /></header>
        <p className="text-xs font-semibold uppercase tracking-[.12em] text-mint">For transport operators</p>
        <div className="mt-2 flex items-center gap-2"><BackButton fallback="/" label="Live map" className="-ml-1.5" /><h1 className="text-3xl font-semibold">Start with a free pilot on a few vehicles</h1></div>
        <p className="mt-3 text-snow/70">
          Keep the paper manifest if you want. Photograph it, confirm the seats, and every boarded passenger gets a no-install safety link. A cash-desk close then ties cash to the sealed manifest, so unrecorded fares are visible.
        </p>
        <ul className="mt-6 space-y-3 text-sm text-snow/80">
          <li className="card p-4"><b className="text-snow">Safety links, automatically.</b> Family follow that vehicle live, with nothing to install.</li>
          <li className="card p-4"><b className="text-snow">Walk-on join.</b> A QR in the bus or the plate plus a short-lived driver PIN.</li>
          <li className="card p-4"><b className="text-snow">Hold online, pay at the park.</b> A 20% deposit keeps the seat; the desk collects the rest.</li>
          <li className="card p-4"><b className="text-snow">A clear cap and an end date.</b> We agree how many vehicles, and when the pilot ends.</li>
        </ul>
        {mine && (
          <section className="card mt-8 p-5" data-testid="pilot-operator">
            <h2 className="font-semibold">{mine.tenant.name}</h2>
            <p className="mt-1 text-sm text-snow/70">
              {mine.pilot.active ? `Pilot active${mine.pilot.maxVehicles ? ` · up to ${mine.pilot.maxVehicles} vehicles` : ""}${mine.pilot.endsAt ? ` · ends ${mine.pilot.endsAt.toISOString().slice(0, 10)}` : ""}.` : "ended" in mine.pilot && mine.pilot.ended ? "This pilot has ended." : "No pilot is set. Ask us to start one."}
              {" "}You have {mine.vehicles} vehicle{mine.vehicles === 1 ? "" : "s"} on record.
            </p>
            <p className="mt-3 text-sm">Last 30 days: <b>{formatNaira(mine.cash.unrecorded)}</b> in cash not closed at the desk ({mine.cash.missingCloses} trip{mine.cash.missingCloses === 1 ? "" : "s"} with no close).</p>
            <Link href="/finance" className="btn btn-soft mt-4">Open the finance view</Link>
          </section>
        )}
        <p className="mt-8 text-sm text-snow/60">
          To start a pilot, talk to us or ask your Safe Corridor admin to set a vehicle cap and end date on your organisation.
        </p>
              </div>
    </main>
  );
}
