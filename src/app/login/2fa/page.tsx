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
          <p className="mb-5 text-sm text-mute">Enter your 6-digit code or a recovery code.</p>
          <SecondStepForm />
        </div>
        <p className="mt-5 text-center text-sm text-snow/60"><Link href="/login" className="underline">Start again</Link></p>
      </div>
    </main>
  );
}
