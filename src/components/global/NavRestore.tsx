"use client";
import { useEffect, useRef, Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { applyScroll, captureScroll, here, readScroll, recordVisit, saveScroll } from "@/lib/client/navHistory";

/**
 * Tracks in-app history and restores window + main-container scroll after back (including the browser
 * back button and swipe gestures). Keyed by pathname + search, applied again as the page finishes rendering.
 */
function NavRestoreInner() {
  const path = usePathname();
  const search = useSearchParams();
  const url = `${path}${search.toString() ? `?${search.toString()}` : ""}`;
  const prev = useRef<string | null>(null);
  const restoring = useRef(false);

  useEffect(() => {
    recordVisit(url);
    if (prev.current && prev.current !== url) saveScroll(prev.current, captureScroll());
    prev.current = url;
    const shot = readScroll(url);
    if (!shot) return;
    restoring.current = true;
    const apply = () => applyScroll(shot);
    apply();
    const ids = [0, 50, 150, 400, 800].map((ms) => setTimeout(apply, ms));
    const done = setTimeout(() => { restoring.current = false; }, 900);
    return () => { ids.forEach(clearTimeout); clearTimeout(done); };
  }, [url]);

  useEffect(() => {
    const save = () => { if (!restoring.current && prev.current) saveScroll(prev.current, captureScroll()); };
    let t = 0;
    const onScroll = () => { if (restoring.current) return; clearTimeout(t); t = window.setTimeout(save, 120); };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("pagehide", save);
    return () => { window.removeEventListener("scroll", onScroll, true); window.removeEventListener("pagehide", save); clearTimeout(t); };
  }, []);

  return null;
}

export function NavRestore() {
  return <Suspense fallback={null}><NavRestoreInner /></Suspense>;
}

/** Used by tests and by record-keeping outside the hook. */
export { recordVisit, canGoBack, safeFallback, here } from "@/lib/client/navHistory";
