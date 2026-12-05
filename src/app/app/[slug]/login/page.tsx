import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getViewer } from "@/lib/auth";
import { activeOnly } from "@/lib/guard";
import { APPS, canUseApp, isAppSlug } from "@/lib/apps";
import { appMetadata } from "@/components/app/AppShell";
import { LoginForm } from "@/app/login/LoginForm";
import { PaxAuth } from "@/app/my-travels/TravelForm";
import { getPassengerSession } from "@/lib/directory";
import { NavIcon } from "@/components/nav/Icon";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return isAppSlug(slug) ? appMetadata(slug, "Sign in") : {};
}

export default async function AppLogin({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isAppSlug(slug)) notFound();
  const a = APPS[slug];
  const raw = await getViewer();
  const v = await activeOnly(raw);
  if (v && canUseApp(v, slug)) redirect(`/app/${slug}`);
  if (slug === "passenger" && (await getPassengerSession())) redirect("/app/passenger");
  return (
    <main className="sc-auth sc-app sc-app-bg relative mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center px-5 py-10" data-app={slug}>
      <div className="absolute right-3" style={{ top: "max(.75rem, env(safe-area-inset-top))" }}><ThemeToggle /></div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/icons/apps/${slug}-192.png`} alt="" className="mx-auto h-20 w-20 rounded-[22px] shadow-[0_20px_40px_-18px_rgba(0,0,0,.7)] ring-1 ring-fg/10" />
      <h1 className="mt-5 text-center text-2xl font-semibold">{a.short}</h1>
      <p className="mt-1 text-center text-sm text-snow/55">For {a.who.charAt(0).toLowerCase() + a.who.slice(1)}</p>
      {raw && !v && <p className="mt-5 rounded-xl bg-amber/12 p-3 text-sm text-amber ring-1 ring-amber/30"><Link className="font-semibold underline" href={`/account?force=password&next=/app/${slug}`}>Finish account set-up</Link> to continue.</p>}
      {v && !canUseApp(v, slug) && <p className="mt-5 rounded-xl bg-alert/12 p-3 text-sm text-alert ring-1 ring-alert/30">No access to the {a.short} app.</p>}
      <div className="card mt-7 p-5 sm:p-6">
        <LoginForm next={`/app/${slug}`} />
      </div>
      {slug === "passenger" && (
        <details className="card group mt-3 p-5"><summary className="flex cursor-pointer list-none items-center gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden"><NavIcon name="Smartphone" size="sm" />Sign in with a phone code<NavIcon name="ChevronDown" size="sm" className="ml-auto !bg-transparent text-snow/40 transition group-open:rotate-180" /></summary><div className="mt-4"><PaxAuth next="/app/passenger" /></div></details>
      )}
      <p className="mt-8 flex items-center justify-center gap-2 text-xs text-snow/40"><Logo className="text-xs opacity-80" /></p>
    </main>
  );
}
