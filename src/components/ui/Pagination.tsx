"use client";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PAGE_SIZES, clampSize, fitPage, pageCount, pageRange, pageWindow } from "@/lib/paging";
import { savePageSize } from "@/lib/client/pageSize";

interface Props {
  total: number; page: number; size: number;
  /** Second list on the same page: its page lives in `?<name>_page=`. */
  name?: string;
  /** Browser-side lists pass these instead of using the URL. */
  onPage?: (p: number) => void; onSize?: (n: number) => void;
  className?: string;
}

/** The one pagination control: "26–50 of 132", page buttons and a page-size picker (10, 25, 50, 100 or custom) that is remembered sitewide. */
export function Pagination({ total, page, size, name, onPage, onSize, className = "" }: Props) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState(String(size));
  const pages = pageCount(total, size);
  const cur = fitPage({ page, size, offset: 0 }, total).page;
  const r = pageRange({ page: cur, size, offset: 0 }, total);
  const key = name ? `${name}_page` : "page";
  if (total <= PAGE_SIZES[0] && cur === 1) return null;

  const hrefFor = (p: number, s = size) => {
    const q = new URLSearchParams(sp.toString());
    if (p <= 1) q.delete(key); else q.set(key, String(p));
    q.set("size", String(s));
    return `${path}?${q.toString()}`;
  };
  const go = (p: number) => { if (onPage) onPage(p); else router.push(hrefFor(p), { scroll: false }); };
  const setSize = (n: number) => {
    const s = savePageSize(n);
    setCustom(false);
    if (onSize) onSize(s);
    else { const q = new URLSearchParams(sp.toString()); q.delete(key); for (const k of [...q.keys()]) if (k.endsWith("_page")) q.delete(k); q.set("size", String(s)); router.push(`${path}?${q.toString()}`, { scroll: false }); }
  };
  const standard = (PAGE_SIZES as readonly number[]).includes(size);
  const btn = "inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-sm tabular transition-colors";

  return (
    <nav aria-label="Pagination" data-testid="pagination" className={`flex flex-wrap items-center justify-between gap-3 border-t border-line px-1 pt-3 text-sm ${className}`}>
      <p className="text-xs text-snow/55 tabular" data-testid="page-range">{r.from}–{r.to} of {r.total.toLocaleString("en-NG")}</p>
      <div className="flex items-center gap-1">
        <button type="button" className={`${btn} text-snow/70 hover:bg-fg/5 disabled:opacity-30`} disabled={cur <= 1} onClick={() => go(cur - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        {pageWindow(cur, pages).map((p, i) => p === "…" ? <span key={`g${i}`} className="px-1 text-snow/35">…</span> : (
          <button key={p} type="button" onClick={() => go(p)} aria-current={p === cur ? "page" : undefined} className={`${btn} ${p === cur ? "bg-mint/15 font-semibold text-mint" : "text-snow/70 hover:bg-fg/5"}`}>{p}</button>
        ))}
        <button type="button" className={`${btn} text-snow/70 hover:bg-fg/5 disabled:opacity-30`} disabled={cur >= pages} onClick={() => go(cur + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <label className="flex items-center gap-2 text-xs text-snow/55">
        Per page
        {custom ? (
          <form onSubmit={(e) => { e.preventDefault(); setSize(clampSize(draft, size)); }} className="flex items-center gap-1">
            <input type="number" min={1} max={500} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Custom page size" data-testid="page-size-custom" className="dark-field !w-20 !py-1" />
            <button className="btn btn-mint btn-sm !py-1">Set</button>
          </form>
        ) : (
          <select value={standard ? String(size) : "custom"} aria-label="Rows per page" data-testid="page-size" className="dark-field !w-auto !py-1"
            onChange={(e) => { if (e.target.value === "custom") { setDraft(String(size)); setCustom(true); } else setSize(Number(e.target.value)); }}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            <option value="custom">{standard ? "Custom…" : `Custom (${size})`}</option>
          </select>
        )}
      </label>
    </nav>
  );
}
