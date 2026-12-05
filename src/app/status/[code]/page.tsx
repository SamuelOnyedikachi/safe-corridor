import Link from "next/link";
import { publicTripStatus, publicDelay } from "@/lib/publicStatus";
import { ArrowRight, ChevronRight, PhoneCall, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";
import { allow } from "@/lib/rateLimit";
import { clientIp } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trip status" };

export default async function StatusPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const PUBLIC_DELAY_MIN = await publicDelay();
  const ok = allow(`status:${await clientIp()}`, 60, 10 * 60_000);
  const s = ok ? await publicTripStatus(decodeURIComponent(code)) : null;
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 pb-10 pt-5">
      <div className="mx-auto max-w-md">
        <header className="flex items-center justify-between"><Link href="/" aria-label="Safe Corridor home"><Logo /></Link><ThemeToggle /></header>
        {!ok ? <p className="card mt-8 p-6">Too many checks. Try later.</p> : !s ? (
          <div className="card mt-8 p-6 text-center">
            <span className="mx-auto mb-3 flex w-fit"><NavIcon name="Search" size="lg" /></span>
            <h1 className="text-xl font-semibold">Trip not found</h1>
            <p className="mt-2 text-snow/70">Check the code on the ticket, for example <b>SC-7KQ2M</b>.</p>
            <Link href="/" className="btn btn-primary mt-5">Try again</Link>
          </div>
        ) : (
          <div className="card mt-6 overflow-hidden !p-0" data-testid="status-view">
            <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E35] to-[#0B1426] p-6 text-[#F4F6F8]">
              <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-mint/15 blur-3xl" aria-hidden />
              <p className="text-xs font-semibold uppercase tracking-[.1em] text-white/55"><span className="font-mono">{s.code}</span> · {s.operator}</p>
              <p className="mt-3 flex items-center gap-2 text-sm text-white/70"><span className="truncate">{s.origin}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-mint" aria-hidden /><span className="truncate">{s.destination}</span></p>
              <h1 className="mt-2 text-[26px] font-semibold leading-tight">{s.headline}</h1>
              {s.detail && <p className="mt-1.5 text-sm text-white/60">{s.detail}</p>}
            </div>
            <div className="grid grid-cols-2 divide-x divide-fg/[0.06]">
              <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Expected arrival</p><p className="mt-1 font-semibold tabular">{s.eta ?? "—"}</p></div>
              <div className="p-4"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Seats on manifest</p><p className="mt-1 font-semibold tabular">{s.seatsFilled}</p></div>
            </div>
            <p className="flex items-start gap-2 border-t border-fg/[0.06] p-4 text-xs leading-relaxed text-snow/60">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-mint" aria-hidden />
              <span>For safety, the public view is {PUBLIC_DELAY_MIN} minutes behind and shows only the nearest town. If something is wrong, the operator and control room are already watching.</span>
            </p>
            <a href="tel:112" className="flex items-center gap-3 border-t border-fg/[0.06] p-4 text-sm font-semibold text-alert"><PhoneCall className="h-4 w-4" aria-hidden />In an emergency call 112<ChevronRight className="ml-auto h-4 w-4 opacity-60" aria-hidden /></a>
          </div>
        )}
      </div>
    </main>
  );
}
