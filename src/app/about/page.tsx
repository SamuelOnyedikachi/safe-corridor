import Link from "next/link";
import { Logo } from "@/components/Logo";
import { publicDelay } from "@/lib/publicStatus";

export const dynamic = "force-dynamic";

export const metadata = { title: "About and privacy" };

export default async function About() {
  const PUBLIC_DELAY_MIN = await publicDelay();
  return (
    <main className="min-h-screen bg-[#07101F] text-snow">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-5">
        <Link href="/"><Logo light /></Link>
        <Link href="/" className="btn btn-ghost text-sm">Back to the map</Link>
      </header>
      <article className="mx-auto max-w-3xl space-y-10 px-5 pb-20 text-[15px] leading-relaxed text-snow/80">
        <section>
          <h1 className="text-3xl font-semibold text-snow">About Safe Corridor</h1>
          <p className="mt-3">Safe Corridor tracks inter-state buses and fleets on Nigerian roads, keeps a passenger manifest for every trip, and gets alarms to the right people fast: operator control rooms, a central 24/7 room, FRSC, police and emergency services.</p>
          <ul className="mt-4 list-disc space-y-1.5 pl-5">
            <li>Every seat is on a manifest, with a next of kin, before departure.</li>
            <li>Vehicles report by GPS tracker or the driver&apos;s phone. Control rooms see long stops, detours and silence on risky stretches.</li>
            <li>Panic, duress and crash alarms must be acknowledged within 2 minutes, or the central room takes over.</li>
          </ul>
        </section>
        <section id="privacy">
          <h2 className="text-2xl font-semibold text-snow">Privacy and the NDPA</h2>
          <p className="mt-3">We process personal data under the Nigeria Data Protection Act 2023. In short:</p>
          <ul className="mt-4 list-disc space-y-1.5 pl-5">
            <li><b className="text-snow">The public map is delayed and coarse.</b> Positions are {PUBLIC_DELAY_MIN} minutes old and rounded to about 2 km. Plates are partly hidden. Trip codes, drivers and passengers are never shown publicly.</li>
            <li><b className="text-snow">Live positions are for authorised staff only,</b> and only for the vehicles they are responsible for.</li>
            <li><b className="text-snow">Passenger names and phone numbers are encrypted.</b> Every view of a manifest is logged with who opened it and why.</li>
            <li><b className="text-snow">Next of kin are contacted only in a confirmed emergency.</b></li>
            <li><b className="text-snow">Position history is deleted after 90 days</b> unless an incident is under investigation.</li>
          </ul>
          <p className="mt-4">To ask what we hold about you, or to correct or delete it, contact the transport operator that issued your ticket or the Safe Corridor data protection officer.</p>
        </section>
      </article>
    </main>
  );
}
