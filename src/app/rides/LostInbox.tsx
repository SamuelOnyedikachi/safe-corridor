import Link from "next/link";
import { ChevronRight, Package } from "lucide-react";
import type { LostRow } from "@/lib/lostItems";
import { LOST_STATUS } from "@/lib/lostItems.labels";

const TZ = "Africa/Lagos";
const when = (iso: string) => new Intl.DateTimeFormat("en-NG", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(iso));

/** Left-item requests sent to me as a driver (also shown in the driver app's Messages tab). */
export function LostInbox({ rows, title = "Left in your vehicle" }: { rows: LostRow[]; title?: string }) {
  return (
    <section className="card overflow-hidden" data-testid="lost-inbox">
      <h2 className="flex items-center gap-2 border-b border-fg/[0.06] px-4 py-3 text-sm font-semibold"><Package className="h-4 w-4 text-mint" aria-hidden />{title}</h2>
      <ul>
        {rows.map((r) => (
          <li key={r.id} className="border-b border-fg/[0.06] last:border-0">
            <Link href={`/rides/lost/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-fg/[0.03]">
              <span className="min-w-0 flex-1">
                <b className="block truncate text-sm">{r.item}</b>
                <span className="block text-xs text-snow/50">{r.reporterFirst}{r.plate ? ` · ${r.plate}` : ""} · {when(r.createdAt)} WAT</span>
              </span>
              <span className={`pill ${r.status === "open" ? "bg-amber/15 text-amber" : r.status === "reported" ? "bg-alert/10 text-alert" : "bg-mint/12 text-mint"}`}>{LOST_STATUS[r.status] ?? r.status}</span>
              <ChevronRight className="h-4 w-4 text-snow/40" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
