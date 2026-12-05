import Link from "next/link";
import { Bus, Building2, Shield, Siren, UserRound, Ambulance, LogOut } from "lucide-react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";
import type { Viewer } from "@/lib/auth";
import { roleHintFor } from "@/lib/permissions";
import { appSignOut } from "@/app/app/actions";

const ICONS: Record<string, typeof Bus> = {
  driver: Bus, passenger: UserRound, agency: Shield, ambulance: Ambulance, park: Building2, agent: Building2, staff: Shield,
};

export function WrongRole({ v, attempted }: { v: Viewer; attempted?: string }) {
  const h = roleHintFor(v);
  const Icon = ICONS[h.slug] ?? UserRound;
  return (
    <main className="sc-auth sc-app-bg relative mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-5 py-10">
      <div className="absolute right-3" style={{ top: "max(.75rem, env(safe-area-inset-top))" }}><ThemeToggle /></div>
      <div className="card p-6 text-center sm:p-8" data-testid="wrong-role">
        <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-mint/15 text-mint ring-1 ring-mint/30">
          <Icon className="h-8 w-8" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">You seem to be a {h.label}</h1>
        <p className="mt-2 text-sm text-snow/65">This page is for a different role. Continue to your app, or sign out.</p>
        <Link href={h.href} className="btn btn-primary btn-lg mt-6 w-full">Continue as {h.label}</Link>
        <form action={appSignOut.bind(null, "home")} className="mt-3">
          <button type="submit" className="btn btn-soft w-full"><LogOut className="h-4 w-4" aria-hidden />Sign out</button>
        </form>
      </div>
      <p className="mt-8 flex justify-center"><Logo className="text-xs opacity-80" /></p>
    </main>
  );
}
