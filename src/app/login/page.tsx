import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { homeFor } from "@/lib/permissions";
import { safeRoleNext } from "@/lib/apps";
import { Logo } from "@/components/Logo";
import { LoginForm } from "./LoginForm";
import { NavIcon } from "@/components/nav/Icon";
import { ThemeToggle } from "@/components/app/AppClient";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string; add?: string }> }) {
  const { next, expired, add } = await searchParams;
  const v = await getViewer();
  const adding = add === "1";
  if (v && !adding) redirect(next ? safeRoleNext(next, v) : homeFor(v));
  return (
    <main className="sc-auth sc-app-bg relative grid min-h-[100dvh] place-items-center px-4 py-10">
      <div className="absolute right-3 top-3" style={{ top: "max(.75rem, env(safe-area-inset-top))" }}><ThemeToggle /></div>
      <div className="w-full max-w-sm">
        <div className="mb-7 flex justify-center"><Logo className="text-xl" /></div>
        <div className="card p-6 sm:p-7">
          <div className="mb-5 flex items-center gap-3"><NavIcon name="KeyRound" size="lg" tint="mint" /><div><h1 className="text-lg font-semibold leading-tight">Staff sign in</h1><p className="text-xs text-snow/50">Control room, parks, operators and agencies</p></div></div>
          {expired && <p className="mb-4 rounded-xl bg-amber/12 px-3 py-2.5 text-sm text-amber ring-1 ring-amber/30">Sign-in expired. Start again.</p>}
          {adding && v && <p className="mb-4 rounded-xl bg-fg/8 px-3 py-2.5 text-sm text-snow/70 ring-1 ring-fg/15">Add another account. Your current sign-in stays on this device.</p>}
          <LoginForm next={next} add={adding} />
        </div>
        <p className="mt-6 text-center text-sm text-snow/60"><Link href="/" className="underline-offset-2 hover:text-snow hover:underline">Check a trip as a family member</Link> <span className="text-snow/30">·</span> <Link href="/docs" className="underline-offset-2 hover:text-snow hover:underline">Docs</Link></p>
      </div>
    </main>
  );
}
