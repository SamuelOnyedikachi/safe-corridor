import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/app/AppClient";
import { JoinForm } from "./JoinForm";

export const metadata = { title: "Join a trip" };

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ plate?: string }> }) {
  const { plate } = await searchParams;
  return (
    <main className="sc-app sc-app-bg min-h-[100dvh] px-4 py-8">
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center justify-between"><Logo /><ThemeToggle /></div>
        <h1 className="mb-1 text-xl font-semibold">Join a trip</h1>
        <p className="mb-4 text-sm text-snow/60">
          Enter the plate and the driver’s current PIN, or scan the sticker in the vehicle.
        </p>
        <JoinForm plate={plate} />
      </div>
    </main>
  );
}
