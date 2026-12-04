import Link from "next/link";
import type { Viewer } from "@/lib/auth";
import type { Paging } from "@/lib/paging";
import { Badge, Empty } from "@/components/admin/ui";
import { Pagination } from "@/components/ui/Pagination";
import { EVENT_LABEL, OUTCOME_LABEL, OUTCOME_TONE, zoneEvents, type ZoneEventFilter } from "@/lib/geofence/history";
import { drillHref } from "@/lib/drill";

const fmt = (iso: string) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(iso));

/**
 * Zone entry and exit history as a drill-down list (25 a page by default, the viewer's remembered page size otherwise).
 * `hide` drops the column that is already the page's subject (the zone on a zone page, the vehicle on a vehicle list).
 * `name` gives the list its own `?<name>_page=` when the page has another paged list.
 */
export async function ZoneHistory({ v, filter, paging, name, hide = [], empty = "No zone events yet." }: { v: Viewer; filter: ZoneEventFilter; paging: Paging; name?: string; hide?: ("zone" | "vehicle" | "trip")[]; empty?: string }) {
  const r = await zoneEvents(v, filter, paging);
  const all = drillHref("zone_events", { geofence: filter.geofence, vehicle: filter.vehicle, trip: filter.trip });
  return (
    <div data-testid="zone-history">
      {r.rows.length === 0 ? <Empty>{empty}</Empty> : (
        <div className="overflow-x-auto">
          <table className="sc-table">
            <thead><tr><th>When (WAT)</th><th>Event</th>{!hide.includes("zone") && <th>Zone</th>}{!hide.includes("vehicle") && <th>Vehicle</th>}{!hide.includes("trip") && <th>Trip</th>}<th>Outcome</th></tr></thead>
            <tbody>
              {r.rows.map((e) => (
                <tr key={e.id}>
                  <td className="tabular">{fmt(e.at)}</td>
                  <td>{EVENT_LABEL[e.event] ?? e.event}{e.dwellMin ? ` · ${e.dwellMin} min` : ""}</td>
                  {!hide.includes("zone") && <td>{e.geofenceId ? <Link href={`/admin/geofences/${e.geofenceId}`} className="font-medium text-mint hover:underline">{e.zoneName}</Link> : e.zoneName}<span className="ml-1.5 text-xs text-snow/45">{e.kindLabel}</span></td>}
                  {!hide.includes("vehicle") && <td className="tabular"><Link href={drillHref("zone_events", { vehicle: e.vehicleId })} className="hover:text-mint hover:underline">{e.plate}</Link><span className="ml-1.5 text-xs text-snow/45">{e.operator}</span></td>}
                  {!hide.includes("trip") && <td className="tabular">{e.tripId ? <Link href={drillHref("zone_events", { trip: e.tripId })} className="hover:text-mint hover:underline">{e.tripCode ?? "Trip"}</Link> : "—"}</td>}
                  <td>{e.incidentId ? <Link href={`/incidents/${e.incidentId}`}><Badge tone={OUTCOME_TONE[e.outcome] ?? "mute"}>{OUTCOME_LABEL[e.outcome] ?? e.outcome}</Badge></Link> : <Badge tone={OUTCOME_TONE[e.outcome] ?? "mute"}>{OUTCOME_LABEL[e.outcome] ?? e.outcome}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Pagination total={r.total} page={r.page} size={paging.size} name={name} className="flex-1" />
        {r.total > 0 && <Link href={all} className="text-xs font-semibold text-mint hover:underline">Open full list</Link>}
      </div>
    </div>
  );
}
