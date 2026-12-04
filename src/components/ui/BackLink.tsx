"use client";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";

/** Chevron back: returns to the page the viewer came from, or to `fallback` when they opened the link directly. */
export function BackLink({ fallback, label = "Back", className = "" }: { fallback: string; label?: string; className?: string }) {
  const router = useRouter();
  return (
    <button type="button" data-testid="back" onClick={() => { if (typeof history !== "undefined" && history.length > 1 && document.referrer.startsWith(location.origin)) router.back(); else router.push(fallback); }}
      className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-sm text-snow/70 transition-colors hover:bg-fg/5 hover:text-snow ${className}`}>
      <ChevronLeft aria-hidden className="h-4 w-4" />{label}
    </button>
  );
}
