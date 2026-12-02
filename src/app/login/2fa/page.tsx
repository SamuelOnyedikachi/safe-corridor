import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { PENDING_COOKIE, readPending } from "@/lib/totp";
import { SecondStepForm } from "./SecondStepForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-step sign-in" };

export default async function SecondStepPage() {
  if (!readPending((await cookies()).get(PENDING_COOKIE)?.value)) redirect("/login?expired=1");
  return (
    <main className="grid min-h-screen place-items-center bg-night px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center"><Logo light className="text-xl" /></div>
        <div className="card p-6">
          <h1 className="mb-1 text-lg font-semibold">Two-step sign-in</h1>
          <p className="mb-5 text-sm text-mute">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
          <SecondStepForm />
        </div>
        <p className="mt-5 text-center text-sm text-snow/60"><Link href="/login" className="underline">Start again</Link> · Lost your phone? Ask the super admin to reset two-step sign-in.</p>
      </div>
    </main>
  );
}
