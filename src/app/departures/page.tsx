import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { isCentral, tenantIdsWith } from "@/lib/permissions";
import { StaffHeader } from "@/components/StaffHeader";
import { PageHeading } from "@/components/admin/ui";
import { DrillCard } from "@/components/ui/Drill";
import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { ActionForm } from "@/components/admin/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { DELAY_REASONS, departuresFor } from "@/lib/schedules";
import { cancelTrip, changeVehicle, clearDelay, delayTrip } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Departures" };
const hm = (d: Date) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const RUNNERS = ["owner_admin", "park_clerk", "control_operator"] as const;

type Row = Awaited<ReturnType<typeof departuresFor>>[number];
function status(r: Row, now: number) {
  const t = r.t;
  if (t.status === "cancelled") return { label: "Cancelled", cls: "bg-alert/15 text-[#FF8A8E]", note: t.cancelReason };
  if (t.status === "arrived") return { label: "Arrived", cls: "bg-fg/5 text-snow/55", note: t.arrivedAt ? `at ${hm(t.arrivedAt)}` : null };
  if (t.status === "departed") return { label: "Departed", cls: "bg-mint/15 text-mint", note: t.departedAt ? `at ${hm(t.departedAt)}` : null };
  if (t.delayedUntil) return { label: `Delayed · ${hm(t.delayedUntil)}`, cls: "bg-amber/15 text-amber", note: t.delayReason };
  if (t.status === "boarding") return { label: "Boarding", cls: "bg-sky/15 text-sky", note: null };
  if (t.scheduledAt.getTime() < now - 10 * 60_000) return { label: "Late", cls: "bg-amber/15 text-amber", note: "Not departed yet" };
  return { label: "On time", cls: "bg-fg/5 text-snow/80", note: null };
}

export default async function DeparturesPage({ searchParams }: { searchParams: Promise<{ park?: string; show?: string; tv?: string; page?: string; size?: string }> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || isCentral(x) || tenantIdsWith(x, [...RUNNERS]).length > 0, "/departures");
  const sp = await searchParams;
  const { park = "", tv } = sp;
  const show = ["upcoming", "all", "delayed", "departed", "cancelled"].includes(sp.show ?? "") ? sp.show! : "upcoming";
  const paging = await pagingFor(v, sp);
  const scope = v.isSuperAdmin || isCentral(v) ? null : tenantIdsWith(v, [...RUNNERS]);
  const canRun = (tid: string) => v.isSuperAdmin || tenantIdsWith(v, [...RUNNERS]).includes(tid);
  const now = Date.now();
  const all = await departuresFor(scope, new Date(now), /^[0-9a-f-]{36}$/.test(park) ? park : undefined);
  const isOpen = (r: Row) => ["scheduled", "boarding"].includes(r.t.status);
  const rows = all.filter((r) => show === "all" ? true : show === "delayed" ? !!r.t.delayedUntil && isOpen(r) : show === "departed" ? r.t.status === "departed" : show === "cancelled" ? r.t.status === "cancelled" : isOpen(r));
  const shown = tv ? rows : pageSlice(rows, paging);
  const parks = await db.select({ id: schema.parks.id, name: schema.parks.name }).from(schema.parks)
    .where(and(eq(schema.parks.active, true), scope === null ? undefined : inArray(schema.parks.tenantId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]))).orderBy(asc(schema.parks.name));
  const vehicles = await db.select({ id: schema.vehicles.id, plate: schema.vehicles.plate, tenantId: schema.vehicles.tenantId }).from(schema.vehicles)
    .where(and(eq(schema.vehicles.active, true), inArray(schema.vehicles.tenantId, [...new Set(rows.map((r) => r.t.tenantId))].concat("00000000-0000-0000-0000-000000000000")))).orderBy(asc(schema.vehicles.plate));
  const counts = { upcoming: all.filter((r) => ["scheduled", "boarding"].includes(r.t.status)).length, departed: all.filter((r) => r.t.status === "departed").length, delayed: all.filter((r) => r.t.delayedUntil && ["scheduled", "boarding"].includes(r.t.status)).length, cancelled: all.filter((r) => r.t.status === "cancelled").length };
  const q = (o: Record<string, string>, withTv = !!tv) => "?" + new URLSearchParams({ ...(park ? { park } : {}), ...(show !== "upcoming" ? { show } : {}), ...(withTv ? { tv: "1" } : {}), ...o }).toString();
  const big = !!tv;
  return (
    <div className="min-h-screen bg-night text-snow">
      {!big && <StaffHeader v={v} active="/departures" />}
      <AutoRefresh seconds={big ? 20 : 30} />
      <main id="departures-board" data-k="Departures board" className={`mx-auto ${big ? "max-w-none px-8 py-6" : "max-w-6xl px-4 py-6"}`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PageHeading size={big ? "xl" : "md"} icon="CalendarClock" title="Departures" actions={<span className="text-xs text-snow/50">Updated {hm(new Date(now))}</span>} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <form className="flex gap-2">
              {show !== "upcoming" && <input type="hidden" name="show" value={show} />}{tv && <input type="hidden" name="tv" value={tv} />}
              <select name="park" defaultValue={park} className="dark-field !w-48 !py-1.5"><option value="">All parks</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <button className="btn btn-ghost btn-sm">Show</button>
            </form>
            <Link href={q({ show: show === "all" ? "upcoming" : "all" })} className="btn btn-ghost btn-sm">{show === "all" ? "Hide departed" : "Show departed & cancelled"}</Link>
            <Link href={tv ? q({}, false) : q({}, true)} className="btn btn-ghost btn-sm">{tv ? "Exit board view" : "Board view"}</Link>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          {([["Still to leave", counts.upcoming, "text-snow", "Hourglass", "upcoming"], ["Delayed", counts.delayed, counts.delayed ? "text-amber" : "text-snow", "Timer", "delayed"], ["Departed", counts.departed, "text-mint", "Bus", "departed"], ["Cancelled", counts.cancelled, counts.cancelled ? "text-[#FF8A8E]" : "text-snow", "CircleCheck", "cancelled"]] as const).map(([l, n, c, ic, key]) => (
            <div key={l} className="min-w-36"><DrillCard compact icon={ic} label={l} value={n} tone={c} href={q({ show: key })} active={show === key} /></div>
          ))}
        </div>
        <div className="sc-panel mt-4 overflow-x-auto !p-0">
          {rows.length === 0 ? <p className="p-8 text-center text-snow/50">No departures here.</p> : (
            <table className={`sc-table w-full ${big ? "text-lg" : "text-sm"}`}>
              <thead><tr><th>Time</th><th>To</th><th>Route</th><th>Vehicle</th><th>Seats</th><th>Status</th>{!big && <th></th>}</tr></thead>
              <tbody>
                {shown.map((r) => {
                  const st = status(r, now), open = ["scheduled", "boarding"].includes(r.t.status), mine = canRun(r.t.tenantId);
                  return (
                    <tr key={r.t.id} className={r.t.status === "cancelled" ? "opacity-60" : ""}>
                      <td className="tabular"><span className={`font-semibold ${r.t.delayedUntil && open ? "text-snow/40 line-through" : ""}`}>{hm(r.t.scheduledAt)}</span>{r.t.delayedUntil && open && <span className="ml-2 font-semibold text-amber">{hm(r.t.delayedUntil)}</span>}</td>
                      <td><div className={`${big ? "text-xl" : ""} font-semibold`}>{r.destination}</div><div className="text-xs text-snow/45">from {r.origin}{r.park ? ` · ${r.park}` : ""}</div></td>
                      <td><div>{r.operator}</div><div className="text-xs text-snow/45 tabular">{r.t.code}{r.t.scheduleId ? " · scheduled" : ""}</div></td>
                      <td><div className="tabular">{r.plate}</div><div className="text-xs text-snow/45">{r.driver ?? "No driver yet"}</div></td>
                      <td className="tabular"><Link href={`/park/trips/${r.t.id}`} data-drill="" className="hover:text-mint hover:underline">{r.pax}/{r.seats}</Link></td>
                      <td><span className={`pill ${st.cls}`}>{st.label}</span>{st.note && <div className="mt-1 text-xs text-snow/50">{st.note}</div>}</td>
                      {!big && (
                        <td className="w-[1%] whitespace-nowrap text-right">
                          {open && mine ? (
                            <details className="sc-menu relative inline-block text-left">
                              <summary className="btn btn-ghost btn-sm cursor-pointer list-none">Manage</summary>
                              <div className="absolute right-0 z-20 mt-1 w-72 space-y-3 rounded-xl bg-panel p-3 shadow-2xl ring-1 ring-line">
                                <Link href={`/park/trips/${r.t.id}`} className="btn btn-ghost btn-sm w-full">Open trip & manifest</Link>
                                <ActionForm action={delayTrip.bind(null, r.t.id)} className="space-y-2">
                                  <div className="text-xs font-semibold text-snow/60">Post a delay</div>
                                  <div className="flex gap-2"><select name="minutes" defaultValue="30" className="dark-field !py-1">{[15, 30, 45, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>+{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select>
                                    <select name="reason" className="dark-field !py-1">{DELAY_REASONS.map((x) => <option key={x}>{x}</option>)}</select></div>
                                  <input name="other" placeholder="Details (optional)" className="dark-field !py-1" />
                                  <button className="btn btn-sm btn-mint w-full">Post delay</button>
                                </ActionForm>
                                {r.t.delayedUntil && <ActionForm action={clearDelay.bind(null, r.t.id)} compact><button className="btn btn-ghost btn-sm">Clear delay</button></ActionForm>}
                                <ActionForm action={changeVehicle.bind(null, r.t.id)} className="flex gap-2">
                                  <select name="vehicleId" defaultValue={r.t.vehicleId} className="dark-field !py-1">{vehicles.filter((x) => x.tenantId === r.t.tenantId).map((x) => <option key={x.id} value={x.id}>{x.plate}</option>)}</select>
                                  <button className="btn btn-ghost btn-sm">Swap</button>
                                </ActionForm>
                                <ActionForm action={cancelTrip.bind(null, r.t.id)} confirm="Cancel this departure?" className="space-y-2">
                                  <div className="flex gap-2"><select name="reason" className="dark-field !py-1">{DELAY_REASONS.map((x) => <option key={x}>{x}</option>)}</select><button className="btn btn-ghost btn-sm !text-alert">Cancel trip</button></div>
                                </ActionForm>
                              </div>
                            </details>
                          ) : r.t.status === "departed" ? <Link href={`/control`} className="text-xs text-snow/50 underline">Track</Link> : null}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        {!tv && <Pagination total={rows.length} page={paging.page} size={paging.size} className="mt-3" />}
      </main>
    </div>
  );
}
