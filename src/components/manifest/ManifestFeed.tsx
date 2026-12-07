import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import type { FeedFilters, FeedRow } from "@/lib/manifestAccess";
import { FRSC_CORRIDORS } from "@/lib/frsc/corridors";
import { CorridorBadge } from "@/components/frsc/CorridorBadge";

const when = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d) : "—");
const STATUS: Record<string, string> = { scheduled: "Scheduled", boarding: "Boarding", departed: "On the road", arrived: "Arrived" };

/** Standing manifest feed (FRSC and super admin): filters in the URL, one row per trip, opens the masked manifest. */
export function ManifestFeed({ rows, filters, action, hidden = {}, convoys = false }: { rows: FeedRow[]; filters: FeedFilters; action: string; hidden?: Record<string, string>; convoys?: boolean }) {
  const sel = "h-10 rounded-xl bg-fg/[0.04] px-3 text-sm ring-1 ring-fg/[0.08] focus:outline-none focus:ring-mint/50";
  return (
    <div className="grid gap-3" data-testid="manifest-feed">
      <form action={action} className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto_auto]">
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-snow/40" aria-hidden />
          <input name="q" defaultValue={filters.q ?? ""} placeholder="Trip code, plate, town or operator" className={`${sel} w-full pl-9`} aria-label="Search manifests" />
        </label>
        <select name="kind" defaultValue={filters.kind ?? "all"} className={sel} aria-label="Trip type">
          <option value="all">All trips</option><option value="public">Public</option><option value="private">Private</option>{convoys && <option value="convoy">Convoys</option>}
        </select>
        <select name="status" defaultValue={filters.status ?? "live"} className={sel} aria-label="Status">
          <option value="live">Live</option><option value="arrived">Arrived</option><option value="all">All</option>
        </select>
        <select name="corridor" defaultValue={filters.corridor ?? ""} className={sel} aria-label="Corridor">
          <option value="">Any road</option><option value="any">Critical corridors</option>
          {FRSC_CORRIDORS.map((c) => <option key={c.key} value={c.key}>{c.n}. {c.name}</option>)}
        </select>
        <button className="btn btn-mint h-10 px-4">Filter</button>
      </form>
      <p className="text-xs text-snow/50">Details stay hidden until you tap Show. Every view is logged.</p>
      {rows.length === 0 && <p className="card p-5 text-sm text-snow/60">No trips match.</p>}
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/trips/${r.id}/manifest`} className="card group flex items-center gap-3 p-4 transition hover:ring-1 hover:ring-mint/30 motion-reduce:transition-none" data-testid="feed-row">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                  <span className="tabular">{r.code}</span><span className="truncate text-snow/80">{r.origin} → {r.destination}</span>
                  {r.kind === "private" && <span className="pill bg-sky/15 text-sky">Private</span>}
                  {r.kind === "convoy" && <span className="pill bg-amber/15 text-amber">Convoy</span>}
                  <CorridorBadge label={r.frsc} title={r.frscName ? `FRSC critical corridor: ${r.frscName}` : undefined} />
                </p>
                <p className="mt-0.5 truncate text-xs text-snow/55">{r.operator} · {r.plate} · {r.pax} on board · {STATUS[r.status] ?? r.status} · {when(r.at)}</p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-snow/35 transition group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
