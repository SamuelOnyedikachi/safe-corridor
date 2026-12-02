import Link from "next/link";
import { publicTripStatus, publicDelay } from "@/lib/publicStatus";
import { Logo } from "@/components/Logo";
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
    <main className="min-h-screen px-5 py-6">
      <div className="mx-auto max-w-md">
        <Link href="/"><Logo /></Link>
        {!ok ? <p className="card mt-8 p-6">Too many checks. Try again in a few minutes.</p> : !s ? (
          <div className="card mt-8 p-6">
            <h1 className="text-xl font-semibold">Trip not found</h1>
            <p className="mt-2 text-ink/70">Check the code on the ticket, for example <b>SC-7KQ2M</b>.</p>
            <Link href="/" className="btn btn-ink mt-5">Try again</Link>
          </div>
        ) : (
          <div className="card mt-8 overflow-hidden">
            <div className="bg-night p-6 text-snow">
              <p className="text-xs font-semibold uppercase tracking-wider text-snow/50">{s.code} · {s.operator}</p>
              <p className="mt-2 text-sm text-snow/70">{s.origin} → {s.destination}</p>
              <h1 className="mt-3 text-2xl font-semibold leading-snug">{s.headline}</h1>
              {s.detail && <p className="mt-1 text-sm text-snow/60">{s.detail}</p>}
            </div>
            <div className="grid grid-cols-2 divide-x divide-black/5 text-center">
              <div className="p-4"><p className="label">Expected arrival</p><p className="font-semibold tabular">{s.eta ?? "—"}</p></div>
              <div className="p-4"><p className="label">Seats on manifest</p><p className="font-semibold tabular">{s.seatsFilled}</p></div>
            </div>
            <p className="border-t border-black/5 p-4 text-xs text-ink/60">For safety, the public view is {PUBLIC_DELAY_MIN} minutes behind and shows only the nearest town. If something is wrong, the operator and control room are already watching. In an emergency call 112.</p>
          </div>
        )}
      </div>
    </main>
  );
}
