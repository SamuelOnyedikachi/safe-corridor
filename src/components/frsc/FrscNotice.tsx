import { ShieldCheck } from "lucide-react";

/** One-line notice wherever trip details are collected. */
export const FRSC_NOTICE = "Your trip details are shared with FRSC for road safety.";

export function FrscNotice({ className = "" }: { className?: string }) {
  return (
    <p className={`flex items-center justify-center gap-1.5 text-xs text-snow/55 ${className}`} data-testid="frsc-notice">
      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-mint" aria-hidden />{FRSC_NOTICE}
    </p>
  );
}
