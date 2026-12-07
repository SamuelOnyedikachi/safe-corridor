"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import Link from "next/link";

export type ProfileView = {
  name: string;
  phone: string;
  nokName: string;
  nokPhone: string;
  nokRelationship: string | null;
  nin: string;
  checks: string;
  trip: string;
  tripHref?: string | null;
  fare: string;
};

/**
 * Passenger directory profile: a themed overlay (centred on desktop, a bottom sheet on phones). The page behind is
 * lightly blurred. Esc, the X, or a click on the backdrop closes it and drops `?id=` from the URL, keeping the search.
 */
export function PassengerProfileModal({ closeHref, profile }: { closeHref: string; profile: ProfileView }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const close = () => router.replace(closeHref);

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const prev = document.activeElement as HTMLElement | null;
    const items = () => [...root.querySelectorAll<HTMLElement>("a,button,[href],input,select,textarea,[tabindex]:not([tabindex='-1'])")].filter((el) => !el.hasAttribute("disabled") && el.tabIndex !== -1);
    (items()[0] ?? root).focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      const list = items();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1]!.focus(); }
      else if (!e.shiftKey && (i === list.length - 1 || i < 0)) { e.preventDefault(); list[0]!.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prevOverflow; prev?.focus?.(); };
    // closeHref is stable for a given open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeHref]);

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6" data-testid="passenger-profile">
      <button type="button" aria-label="Close profile" className="sc-profile-scrim absolute inset-0 backdrop-blur-sm motion-reduce:backdrop-blur-none" onClick={close} />
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="passenger-profile-title" tabIndex={-1}
        className="relative z-10 flex max-h-[90dvh] w-full flex-col overflow-y-auto rounded-t-2xl bg-[var(--sc-surface-solid)] text-snow shadow-2xl ring-1 ring-line sm:max-w-lg sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-fg/10 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Passenger profile</p>
            <h2 id="passenger-profile-title" className="mt-0.5 text-lg font-semibold">{profile.name}</h2>
            <p className="text-xs text-snow/50">This view is logged. The list stays masked; opening a profile reveals the details you are allowed to see.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-snow/70 ring-1 ring-fg/15 hover:bg-fg/10 hover:text-snow">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-snow/50">Name</dt><dd>{profile.name}</dd></div>
          <div><dt className="text-xs text-snow/50">Phone</dt><dd className="tabular">{profile.phone}</dd></div>
          <div className="sm:col-span-2"><dt className="text-xs text-snow/50">Next of kin</dt><dd>{profile.nokName}{profile.nokRelationship ? ` · ${profile.nokRelationship}` : ""} · <span className="tabular">{profile.nokPhone}</span></dd></div>
          <div><dt className="text-xs text-snow/50">NIN</dt><dd className="tabular">{profile.nin}</dd></div>
          <div><dt className="text-xs text-snow/50">Checks done</dt><dd>{profile.checks}</dd></div>
          <div className="sm:col-span-2"><dt className="text-xs text-snow/50">Trip</dt><dd>{profile.tripHref ? <Link href={profile.tripHref} className="text-mint hover:underline">{profile.trip}</Link> : profile.trip}</dd></div>
          <div className="sm:col-span-2"><dt className="text-xs text-snow/50">Fare</dt><dd>{profile.fare}</dd></div>
        </dl>
      </div>
    </div>
  );
}
