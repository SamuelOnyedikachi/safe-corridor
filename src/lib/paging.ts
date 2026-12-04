/**
 * Pagination maths shared by the server and the browser (no database or browser APIs here).
 * Every list shows 25 rows by default; the viewer's own choice (10, 25, 50, 100 or a custom number)
 * is remembered per user (users.prefs.pageSize), with a cookie as the fallback for visitors and first paint.
 */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 500;
export const PAGE_SIZE_COOKIE = "sc_ps";
export const PAGE_SIZE_KEY = "sc.pageSize";

/** A whole number from 1 to 500, or the fallback for anything else. */
export function clampSize(raw: unknown, fallback: number = DEFAULT_PAGE_SIZE): number {
  const n = typeof raw === "string" ? (raw.trim() === "" ? NaN : Number(raw)) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(n)));
}
/** 1-based page number; anything invalid is page 1. */
export function parsePage(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.min(100_000, Math.floor(n)) : 1;
}

export interface Paging { page: number; size: number; offset: number }
/** Page and size from URL params; `saved` is the user's remembered size, used when the URL has none. */
export function resolvePaging(sp: { page?: unknown; size?: unknown }, saved?: unknown): Paging {
  const size = sp.size != null && sp.size !== "" ? clampSize(sp.size, clampSize(saved)) : clampSize(saved);
  const page = parsePage(sp.page);
  return { page, size, offset: (page - 1) * size };
}
export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, size)));
/** The page to show once the total is known (a page past the end falls back to the last page). */
export function fitPage(p: Paging, total: number): Paging {
  const last = pageCount(total, p.size);
  const page = Math.min(p.page, last);
  return { page, size: p.size, offset: (page - 1) * p.size };
}
export function pageSlice<T>(items: readonly T[], p: Paging): T[] {
  const f = fitPage(p, items.length);
  return items.slice(f.offset, f.offset + f.size);
}
/** "26–50 of 132". */
export function pageRange(p: Paging, total: number): { from: number; to: number; total: number } {
  if (total <= 0) return { from: 0, to: 0, total: 0 };
  const f = fitPage(p, total);
  return { from: f.offset + 1, to: Math.min(total, f.offset + f.size), total };
}
/** Page buttons to draw: first, last, and a window around the current page, with "…" for gaps. */
export function pageWindow(page: number, pages: number, span = 1): (number | "…")[] {
  const out: (number | "…")[] = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= span) out.push(i);
    else if (out[out.length - 1] !== "…") out.push("…");
  }
  return out;
}
