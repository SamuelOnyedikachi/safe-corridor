import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { PENDING_COOKIE, readPending } from "@/lib/totp";
import { SecondStepForm } from "./SecondStepForm";
import { NavIcon } from "@/components/nav/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-step sign-in" };

export default async function SecondStepPage() {
  const pending = readPending((await cookies()).get(PENDING_COOKIE)?.value);
  if (!pending) redirect("/login?expired=1");
  const more = (pending.rest?.length ?? 0) > 0 || (pending.attempted ?? 1) > 1;
  return (
    <main className="sc-auth sc-app-bg grid min-h-[100dvh] place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-7 flex justify-center"><Logo className="text-xl" /></div>
        <div className="card p-6 sm:p-7">
          <div className="mb-5 flex items-center gap-3"><NavIcon name="ShieldCheck" size="lg" tint="mint" /><div><h1 className="text-lg font-semibold leading-tight">Two-step sign-in</h1><p className="text-xs text-snow/50">Enter your 6-digit code or a recovery code.{more ? " This account needs a code first." : ""}</p></div></div>
          <SecondStepForm />
        </div>
        <p className="mt-6 text-center text-sm text-snow/60"><Link href="/login" className="underline-offset-2 hover:text-snow hover:underline">Start again</Link></p>
      </div>
    </main>
  );
}
