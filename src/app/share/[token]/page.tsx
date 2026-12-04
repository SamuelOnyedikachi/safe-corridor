import Link from "next/link";
import { Logo } from "@/components/Logo";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { shareView } from "@/lib/privateTrips";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared journey", robots: { index: false, follow: false } };
const t = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

/** A private traveller's journey, shared by their own link: first name, towns and progress only. No coordinates, no plate. */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ok = allow(`share:${await clientIp()}`, 60, 10 * 60_000);
  const s = ok ? await shareView(token) : null;
  return (
    <main className="min-h-screen px-5 py-6">
      <div className="mx-auto max-w-md">
        <Link href="/"><Logo /></Link>
        {!s ? (
          <div className="card mt-8 p-6"><h1 className="text-xl font-semibold">This link has expired</h1><p className="mt-2 text-snow/70">Ask the traveller for a new link.</p></div>
        ) : (
          <div className="card mt-8 overflow-hidden" data-testid="share-view">
            <div className="bg-night p-6 text-snow">
              <p className="text-xs font-semibold uppercase tracking-wider text-snow/50">{s.first}’s journey</p>
              <p className="mt-2 text-sm text-snow/70">{s.origin} → {s.destination}</p>
              <h1 className="mt-3 text-2xl font-semibold">{s.status === "arrived" ? `Arrived in ${s.destination}` : s.near ? `Near ${s.near}` : "On the way"}</h1>
              {s.status !== "arrived" && <div className="mt-3 h-2 overflow-hidden rounded-full bg-fg/10"><div className="h-full bg-mint" style={{ width: `${s.progress}%` }} /></div>}
              {s.emergency && <p className="mt-3 rounded-lg bg-alert/20 p-2 text-sm">Emergency in progress. Responders have been sent.</p>}
            </div>
            <div className="grid grid-cols-2 divide-x divide-fg/5 text-center">
              <div className="p-4"><p className="label">Expected</p><p className="font-semibold tabular">{t(s.etaFrom)}–{t(s.etaTo)} WAT</p></div>
              <div className="p-4"><p className="label">Last update</p><p className="font-semibold tabular">{s.updatedAt ? `${t(s.updatedAt)} WAT` : "—"}</p></div>
            </div>
            <p className="border-t border-fg/5 p-4 text-xs text-snow/60">Nearest town only, never an exact position. Emergency: 112.</p>
          </div>
        )}
      </div>
    </main>
  );
}
