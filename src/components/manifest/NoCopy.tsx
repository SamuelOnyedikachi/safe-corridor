"use client";
import type { ReactNode } from "react";

/** Reasonable barrier against casual copy of a sealed manifest. Does not stop screenshots. */
export function NoCopy({ children, className = "" }: { children: ReactNode; className?: string }) {
  const block = (e: { preventDefault: () => void }) => e.preventDefault();
  return <div className={className} onCopy={block} onCut={block} onContextMenu={block}>{children}</div>;
}
