"use client";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { canGoBack, safeFallback } from "@/lib/client/navHistory";

/**
 * Chevron + short label for detail and sub pages. Uses in-app history when this tab already visited
 * a previous page on the site; otherwise goes to `fallback` (a same-origin path). Never leaves the site.
 */
export function BackButton({ fallback, label = "Back", className = "", testId = "back", compact = false }: {
  fallback: string; label?: string; className?: string; testId?: string; compact?: boolean;
}) {
  const router = useRouter();
  const go = () => {
    const href = safeFallback(fallback);
    if (canGoBack()) router.back();
    else router.push(href);
  };
  return (
    <button type="button" data-testid={testId} onClick={go}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-lg px-1.5 py-1 text-sm text-snow/70 transition-colors hover:bg-fg/5 hover:text-snow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint/50 ${compact ? "-ml-1.5 h-10 px-2" : ""} ${className}`}>
      <ChevronLeft aria-hidden className={compact ? "h-5 w-5" : "h-4 w-4"} />
      <span className={compact ? "text-sm font-medium" : ""}>{label}</span>
    </button>
  );
}

/** @deprecated Use BackButton. Kept so existing imports keep working. */
export const BackLink = BackButton;
