import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";

async function lookup(fd: FormData) {
  "use server";
  const code = String(fd.get("code") ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  redirect(`/status/${encodeURIComponent(code.startsWith("SC-") ? code : "SC-" + code)}`);
}

export default function Home() {
  return (
    <main className="min-h-screen">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
        <Logo />
        <Link href="/login" className="btn btn-ghost !border-ink/20 text-sm">Staff sign in</Link>
      </header>
      <section className="mx-auto grid max-w-5xl gap-10 px-5 pb-16 pt-6 md:grid-cols-[1.1fr_1fr] md:pt-14">
        <div>
          <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-safe">For families and travellers</p>
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight md:text-5xl">Is the bus on its way?</h1>
          <p className="mt-4 max-w-md text-lg text-ink/70">Enter the trip code from the ticket. You will see the nearest town and the arrival window. Exact positions stay with the control room, so travellers stay safe.</p>
          <form action={lookup} className="mt-7 flex max-w-md gap-2">
            <input name="code" required placeholder="Trip code, e.g. SC-7KQ2M" className="field !py-3 text-base uppercase tracking-wider" aria-label="Trip code" />
            <button className="btn btn-safe !px-6">Check</button>
          </form>
          <p className="mt-3 text-sm text-ink/50">Public status is delayed by 30 minutes and shown at town level.</p>
        </div>
        <div className="card overflow-hidden p-0">
          <div className="bg-night p-5 text-snow">
            <p className="text-xs font-semibold uppercase tracking-wider text-snow/50">How Safe Corridor works</p>
            <ul className="mt-4 space-y-4 text-sm">
              {[
                ["Every seat is on a manifest", "Park clerks record passengers and a next of kin before departure."],
                ["Every trip is watched", "Vehicles report by tracker or driver phone. Control rooms see stops, detours and silence on risky stretches."],
                ["Alarms reach people fast", "Panic, duress and crash alerts must be acknowledged in 2 minutes, or the central 24/7 room takes over."],
                ["Families hear in emergencies", "Next of kin are only messaged when an emergency is confirmed."],
              ].map(([t, d]) => (
                <li key={t} className="flex gap-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-safe" /><span><b className="block">{t}</b><span className="text-snow/70">{d}</span></span></li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}
