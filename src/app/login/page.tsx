import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { homeFor } from "@/lib/permissions";
import { Logo } from "@/components/Logo";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; expired?: string }> }) {
  const v = await getViewer();
  if (v) redirect(homeFor(v));
  const { next, expired } = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center bg-night px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center"><Logo light className="text-xl" /></div>
        <div className="card p-6">
          <h1 className="mb-1 text-lg font-semibold">Staff sign in</h1>
          {expired && <p className="mb-4 rounded-md bg-amber/15 px-3 py-2 text-sm text-amber">Sign-in expired. Start again.</p>}
          <LoginForm next={next} />
        </div>
        <p className="mt-5 text-center text-sm text-snow/60"><Link href="/" className="underline">Check a trip as a family member</Link> · <Link href="/docs" className="underline">Docs</Link></p>
      </div>
    </main>
  );
}
