import Link from "next/link";
import { Logo } from "@/components/Logo";
import { BackButton } from "@/components/ui/BackButton";
import { publicDelay } from "@/lib/publicStatus";

export const dynamic = "force-dynamic";

export const metadata = { title: "About and privacy" };

export default async function About() {
  const PUBLIC_DELAY_MIN = await publicDelay();
  return (
    <main className="min-h-screen bg-deep text-snow">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-5">
        <Link href="/"><Logo light /></Link>
      </header>
      <article className="mx-auto max-w-3xl space-y-10 px-5 pb-20 text-[15px] leading-relaxed text-snow/80">
        <section>
          <div className="flex items-center gap-2"><BackButton fallback="/" label="Live map" className="-ml-1.5" /><h1 className="text-3xl font-semibold text-snow">About Safe Corridor</h1></div>
          <p className="mt-3">Live tracking, manifests and fast alarms for inter-state travel in Nigeria.</p>
          <ul className="mt-4 list-disc space-y-1.5 pl-5">
            <li>Every seat is on a manifest before departure.</li>
            <li>Control rooms see long stops, detours and silence.</li>
            <li>Alarms go to the central room if nobody answers in 2 minutes.</li>
          </ul>
        </section>
        <section id="privacy">
          <h2 className="text-2xl font-semibold text-snow">Privacy and the NDPA</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li><b className="text-snow">The public map is delayed {PUBLIC_DELAY_MIN} minutes and coarse.</b></li>
            <li><b className="text-snow">Live positions are for authorised staff only.</b></li>
            <li><b className="text-snow">Passenger data is encrypted. Every manifest view is logged.</b></li>
            <li><b className="text-snow">Next of kin are contacted only in a confirmed emergency.</b></li>
            <li><b className="text-snow">Position history is deleted after 90 days</b> unless an incident needs it.</li>
          </ul>
          <p className="mt-4">Your data rights, corrections and deletion: <Link href="/docs/privacy#rights" className="underline">Privacy docs</Link>.</p>
        </section>
      </article>
    </main>
  );
}
