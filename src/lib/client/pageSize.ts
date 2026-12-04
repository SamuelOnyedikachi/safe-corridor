"use client";
import { useEffect, useState } from "react";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_COOKIE, PAGE_SIZE_KEY, clampSize } from "@/lib/paging";

/** The remembered page size in this browser (cookie first, so it matches what the server used, then localStorage). */
export function readPageSize(): number {
  if (typeof document === "undefined") return DEFAULT_PAGE_SIZE;
  const m = document.cookie.match(new RegExp(`(?:^|; )${PAGE_SIZE_COOKIE}=(\\d+)`));
  if (m) return clampSize(m[1]);
  try { return clampSize(localStorage.getItem(PAGE_SIZE_KEY)); } catch { return DEFAULT_PAGE_SIZE; }
}

/** Remembers a page size everywhere: cookie and localStorage (any visitor) and the user's saved preferences (signed in). */
export function savePageSize(size: number): number {
  const n = clampSize(size);
  try { document.cookie = `${PAGE_SIZE_COOKIE}=${n}; path=/; max-age=31536000; samesite=lax`; } catch { /* ignore */ }
  try { localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* ignore */ }
  fetch("/api/me/prefs", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageSize: n }) }).catch(() => {});
  return n;
}

/** Page state for a list that lives in the browser (live data, drawers). Same remembered size as every server-rendered list. */
export function useClientPaging(resetKey: unknown = "") {
  const [size, setSizeState] = useState(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  useEffect(() => { setSizeState(readPageSize()); }, []);
  useEffect(() => { setPage(1); }, [resetKey]);
  return { page, size, setPage, setSize: (n: number) => { setSizeState(savePageSize(n)); setPage(1); } };
}
