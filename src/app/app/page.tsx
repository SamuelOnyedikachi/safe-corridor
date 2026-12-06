import { redirect } from "next/navigation";
import Link from "next/link";
import { getActiveViewer } from "@/lib/guard";
import { getPassengerSession } from "@/lib/directory";
import { homeFor } from "@/lib/permissions";
import { safeRoleNext } from "@/lib/apps";
import { LoginForm } from "@/app/login/LoginForm";
import { PaxAuth } from "@/app/my-travels/TravelForm";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function AppHome({ searchParams }: { searchParams: Promise<{ next?: string; add?: string }> }) {
  const { next, add } = await searchParams;
  const v = await getActiveViewer();
  const adding = add === "1";
  if (v && !adding) redirect(next ? safeRoleNext(next, v) : homeFor(v));
  if (await getPassengerSession()) redirect("/app/passenger");
  return (
    <main className="sc-auth sc-app-bg relative mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-5 py-10">
      <div className="absolute right-3" style={{ top: "max(.75rem, env(safe-area-inset-top))" }}><ThemeToggle /></div>
      <div className="mb-6 flex justify-center"><Logo className="text-xl" /></div>
      <div className="card p-6 sm:p-7">
        <div className="mb-5 flex items-center gap-3">
          <NavIcon name="KeyRound" size="lg" tint="mint" />
          <div><h1 className="text-lg font-semibold leading-tight">Sign in</h1><p className="text-xs text-snow/50">We’ll take you to the right app for your role</p></div>
        </div>
        {adding && v && <p className="mb-4 rounded-xl bg-fg/8 px-3 py-2.5 text-sm text-snow/70 ring-1 ring-fg/15">Add another account. Your current sign-in stays on this device.</p>}
        <LoginForm next={next && next.startsWith("/") ? next : "/app"} add={adding} />
      </div>
      <details className="card group mt-3 p-5">
        <summary className="flex cursor-pointer list-none items-center gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <NavIcon name="Smartphone" size="sm" />Passenger? Sign in with a phone code
          <NavIcon name="ChevronDown" size="sm" className="ml-auto !bg-transparent text-snow/40 transition group-open:rotate-180" />
        </summary>
        <div className="mt-4"><PaxAuth next="/app/passenger" /></div>
      </details>
      <p className="mt-6 text-center text-sm text-snow/60">
        <Link href="/" className="underline-offset-2 hover:underline">Family trip status</Link>
        <span className="text-snow/30"> · </span>
        <Link href="/login" className="underline-offset-2 hover:underline">Staff desk</Link>
      </p>
    </main>
  );
}
