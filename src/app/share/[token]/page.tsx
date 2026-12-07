import Link from "next/link";
import { ArrowRight, ChevronRight, PhoneCall, ShieldCheck, Siren } from "lucide-react";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";
import { familyLiveView } from "@/lib/familyLinks";
import { FamilyLive } from "@/components/share/FamilyLive";
import { familyFrame } from "@/lib/familyStream";
import { mapClientConfig } from "@/lib/map/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared journey", robots: { index: false, follow: false } };
const t = (iso: string) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

/** Family safety link: live position of this trip's vehicle only, plus trip notes. */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ok = allow(`share:${await clientIp()}`, 60, 10 * 60_000);
  const s = ok ? await familyLiveView(token) : null;
  const live = s && "live" in s ? s : null;
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 pb-10 pt-5">
      <div className="mx-auto max-w-md">
        <header className="flex items-center justify-between"><Link href="/" aria-label="Safe Corridor home"><Logo /></Link><ThemeToggle /></header>
        {!s ? (
          <div className="card mt-8 p-6 text-center"><span className="mx-auto mb-3 flex w-fit"><NavIcon name="Clock" size="lg" /></span><h1 className="text-xl font-semibold">This link has expired</h1><p className="mt-2 text-snow/70">Ask the traveller for a new link.</p></div>
        ) : (
          <div className="card mt-6 overflow-hidden !p-0" data-testid="share-view">
            {live ? <FamilyLive token={token} config={mapClientConfig({ staff: false })} initial={familyFrame(s as unknown as Record<string, unknown>)} path={(live.path ?? []) as [number, number][]} /> : (
              <>
            <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-6 text-[#F4F6F8]">
              <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-mint/15 blur-3xl" aria-hidden />
              <div className="flex items-center gap-2"><p className="text-xs font-semibold uppercase tracking-[.1em] text-white/55">{s.first}’s journey</p><span className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${s.emergency ? "bg-alert/25 text-[#FF8A8E]" : s.status === "arrived" ? "bg-mint/20 text-mint" : "bg-white/10 text-white/80"}`}><span className={`h-1.5 w-1.5 rounded-full ${s.emergency ? "bg-alert pulse" : s.status === "arrived" ? "bg-mint" : "bg-mint pulse"}`} />{s.emergency ? "Emergency" : s.status === "arrived" ? "Arrived" : "Live"}</span></div>
              <p className="mt-3 flex items-center gap-2 text-sm text-white/70"><span className="truncate">{s.origin}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-mint" aria-hidden /><span className="truncate">{s.destination}</span></p>
              <h1 className="mt-2 text-[26px] font-semibold leading-tight">{s.status === "arrived" ? `Arrived in ${s.destination}` : s.near ? `Near ${s.near}` : "On the way"}</h1>
              {s.status !== "arrived" && <div className="mt-4"><div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-mint shadow-[0_0_12px_rgba(61,220,151,.6)]" style={{ width: `${s.progress}%` }} /></div><p className="mt-1.5 text-right text-[11px] text-white/50 tabular">{s.progress}% of the way</p></div>}
              {s.emergency && <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-alert/25 p-3 text-sm ring-1 ring-alert/40"><Siren className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Emergency in progress. Responders have been sent.</p>}
            </div>
            <div className="grid grid-cols-2 divide-x divide-fg/[0.06]">
              <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Expected</p><p className="mt-1 font-semibold tabular">{t(s.etaFrom)}–{t(s.etaTo)} WAT</p></div>
              <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Last update</p><p className="mt-1 font-semibold tabular">{s.updatedAt ? `${t(s.updatedAt)} WAT` : "—"}</p></div>
            </div>
              </>
            )}
            {live && live.notes && live.notes.length > 0 && (
              <div className="border-t border-fg/[0.06] p-4" data-testid="trip-notes">
                <p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Trip updates</p>
                <ul className="mt-2 space-y-2">
                  {live.notes.map((n) => (
                    <li key={n.id} className="text-sm text-snow/80"><span className="font-semibold text-snow">{n.author}</span> · <span className="capitalize text-snow/50">{n.kind}</span><p>{n.body}</p></li>
                  ))}
                </ul>
              </div>
            )}
            <p className="flex items-start gap-2 border-t border-fg/[0.06] p-4 text-xs text-snow/60"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-mint" aria-hidden />Live position of this vehicle only. The public map stays delayed.</p>
            <a href="tel:112" className="flex items-center gap-3 border-t border-fg/[0.06] p-4 text-sm font-semibold text-alert" data-testid="share-emergency"><PhoneCall className="h-4 w-4" aria-hidden />Emergency: 112<ChevronRight className="ml-auto h-4 w-4 opacity-60" aria-hidden /></a>
          </div>
        )}
      </div>
    </main>
  );
}
