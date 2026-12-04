import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getViewer } from "@/lib/auth";
import { activeOnly } from "@/lib/guard";
import { APPS, canUseApp, isAppSlug } from "@/lib/apps";
import { appMetadata } from "@/components/app/AppShell";
import { LoginForm } from "@/app/login/LoginForm";
import { PaxAuth } from "@/app/my-travels/TravelForm";
import { getPassengerSession } from "@/lib/directory";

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
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col justify-center bg-night p-6 text-snow" data-app={slug}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/icons/apps/${slug}-192.png`} alt="" className="mx-auto h-20 w-20 rounded-3xl shadow-2xl" />
      <h1 className="mt-4 text-center text-2xl font-semibold">{a.short}</h1>
      {raw && !v && <p className="mt-4 rounded-xl bg-amber/15 p-3 text-sm text-amber"><Link className="underline" href={`/account?force=password&next=/app/${slug}`}>Finish account set-up</Link> to continue.</p>}
      {v && !canUseApp(v, slug) && <p className="mt-4 rounded-xl bg-alert/15 p-3 text-sm text-alert">No access to the {a.short} app.</p>}
      <div className="mt-6 rounded-2xl bg-panel p-5 text-snow">
        <LoginForm next={`/app/${slug}`} />
      </div>
      {slug === "passenger" && (
        <details className="mt-4 rounded-2xl bg-panel p-5 text-snow"><summary className="cursor-pointer text-sm font-semibold">Sign in with a phone code</summary><div className="mt-4"><PaxAuth next="/app/passenger" /></div></details>
      )}
    </main>
  );
}
