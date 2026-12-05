import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";
import { JoinForm } from "../../JoinForm";

export const metadata = { title: "Join this trip" };
export const dynamic = "force-dynamic";

export default async function JoinQrPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 py-8">
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center justify-between"><Logo /><ThemeToggle /></div>
        <h1 className="mb-1 text-xl font-semibold">Join this trip</h1>
        <p className="mb-4 text-sm text-snow/60">You’re joining from the vehicle QR. Your family can follow once you are added.</p>
        <JoinForm qrToken={token} />
      </div>
    </main>
  );
}
