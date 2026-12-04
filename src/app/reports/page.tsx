import { and, asc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canSeeReports } from "@/lib/permissions";
import { AdminPage, Panel, Empty, Badge, StatCard, CardHeader } from "@/components/admin/ui";
import { TRIGGER_LABEL } from "@/lib/incidents";
import type { Trigger } from "@/lib/rules";
import { addDays, lagosDate } from "@/lib/schedules";
import { alarmReport, fillDays, periodOf, reportScope, tripReport, paymentBreakdown } from "@/lib/reports";
import { complianceReport } from "@/lib/compliance";
import { formatNaira } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reports" };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const secs = (s: number | null) => (s == null ? "—" : s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const mins = (m: number | null) => (m == null ? "—" : `${Math.round(m)} min`);

const KPI_ICONS: [RegExp, string][] = [[/revenue/i, "Banknote"], [/passengers boarded/i, "Users"], [/scheduled/i, "CalendarRange"], [/departed/i, "Bus"], [/on-time/i, "Timer"], [/delay/i, "Hourglass"], [/cancel/i, "CircleCheck"],
  [/false-alarm/i, "Scale"], [/acknowledge|ack/i, "Clock"], [/escalat/i, "Siren"], [/alarm/i, "Siren"], [/score/i, "ShieldCheck"], [/insurance|roadworth|licence/i, "FileText"], [/nin/i, "Fingerprint"]];
function Kpi({ label, value, hint, tone = "" }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return <StatCard icon={KPI_ICONS.find(([re]) => re.test(label))?.[1] ?? "Gauge"} label={label} value={value} hint={hint} tone={tone} />;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; operator?: string; range?: string }> }) {
  const v = await requireViewer(canSeeReports, "/reports");
  const sp = await searchParams;
  const today = lagosDate(new Date());
  const range = Number(sp.range) || 0;
  const p = range ? periodOf(addDays(today, -(range - 1)), today) : periodOf(sp.from, sp.to);
  const scope = reportScope(v);
  const operators = await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants)
    .where(and(inArray(schema.tenants.type, ["company", "fleet"]), scope === null ? undefined : inArray(schema.tenants.id, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"]))).orderBy(asc(schema.tenants.name));
  const operator = sp.operator && operators.some((o) => o.id === sp.operator) ? sp.operator : null;
  const [trips, alarms, pay, comp] = await Promise.all([tripReport(scope, p, operator), alarmReport(scope, p, operator), paymentBreakdown(scope, p, operator), complianceReport(scope)]);
  const qs = new URLSearchParams({ from: p.from, to: p.to, ...(operator ? { operator } : {}) }).toString();
  const maxDay = Math.max(1, ...trips.perDay.map((d) => d.trips));
  const maxTrig = Math.max(1, ...alarms.byTrigger.map((t) => t.n));
  const opName = operator ? operators.find((o) => o.id === operator)?.name : scope === null ? "All operators" : operators.map((o) => o.name).join(", ");
  return (
    <AdminPage v={v} active="/reports" title="Reports" subtitle={`${opName} · ${p.from} to ${p.to} (${p.days} days, WAT)`} wide
      actions={<div className="flex flex-wrap gap-2">
        <a className="btn btn-ghost btn-sm" href={`/api/reports/trips.csv?${qs}`}>Trips CSV</a>
        <a className="btn btn-ghost btn-sm" href={`/api/reports/alarms.csv?${qs}`}>Alarms CSV</a>
        <a className="btn btn-ghost btn-sm" href={`/api/reports/hotspots.csv?${qs}`}>Hotspots CSV</a>
        <a className="btn btn-ghost btn-sm" href={`/api/reports/revenue.csv?${qs}`}>Revenue CSV</a>
        {v.isSuperAdmin && <a className="btn btn-ghost btn-sm" href={`/api/reports/audit.csv?${qs}`}>Audit CSV</a>}
      </div>}>
      <form className="mb-4 flex flex-wrap items-end gap-2 text-sm">
        {[7, 30, 90].map((d) => <a key={d} href={`?range=${d}${operator ? `&operator=${operator}` : ""}`} className={`btn btn-sm ${range === d || (!range && !sp.from && d === 30) ? "btn-mint" : "btn-ghost"}`}>Last {d} days</a>)}
        <label className="ml-2 text-xs text-snow/55">From<input type="date" name="from" defaultValue={p.from} className="dark-field mt-1 !py-1" /></label>
        <label className="text-xs text-snow/55">To<input type="date" name="to" defaultValue={p.to} className="dark-field mt-1 !py-1" /></label>
        {operators.length > 1 && <label className="text-xs text-snow/55">Operator<select name="operator" defaultValue={operator ?? ""} className="dark-field mt-1 !py-1"><option value="">All</option>{operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        <button className="btn btn-ghost btn-sm">Apply</button>
      </form>

      <div className=""><CardHeader icon="Activity" title="Trips" /></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Trips scheduled" value={trips.trips} hint={`${trips.fromSchedules} from recurring schedules`} />
        <Kpi label="Departed" value={trips.departed} hint={`${trips.arrived} arrived`} />
        <Kpi label="On-time departures" value={pct(trips.onTime, trips.departed)} hint="Left within 15 min of schedule" tone="text-mint" />
        <Kpi label="Average departure delay" value={mins(trips.avgDelayMin)} />
        <Kpi label="Cancelled" value={trips.cancelled} hint={pct(trips.cancelled, trips.trips) + " of trips"} tone={trips.cancelled ? "text-amber" : ""} />
        <Kpi label="Passengers boarded" value={trips.passengers} />
        <Kpi label="Revenue recorded" value={formatNaira(trips.revenueKobo)} hint={`${trips.payingPassengers} with a fare entered`} />
      </div>
      <Panel title="Trips per day" className="mt-3">
        {trips.perDay.length === 0 ? <Empty>No trips in this period.</Empty> : (
          <>
          <div className="flex h-32 items-end gap-[3px]" role="img" aria-label="Trips per day">
            {fillDays(trips.perDay, p.from, p.to).map((d) => (
              <div key={d.day} title={`${d.day}: ${d.trips} trips, ${d.cancelled} cancelled`} className="flex h-full flex-1 flex-col justify-end">
                <div className="rounded-t bg-mint/70" style={{ height: `${((d.trips - d.cancelled) / maxDay) * 100}%` }} />
                {d.cancelled > 0 && <div className="bg-amber/80" style={{ height: `${(d.cancelled / maxDay) * 100}%` }} />}
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-snow/40 tabular"><span>{p.from}</span><span>{trips.perDay.length} of {p.days} days with trips · amber = cancelled</span><span>{p.to}</span></div>
          </>
        )}
      </Panel>

      <div className="mt-6"><CardHeader icon="Siren" title="Alarms" /></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Alarms" value={alarms.alarms} hint={`${alarms.confirmed} confirmed emergencies`} />
        <Kpi label="False-alarm rate" value={alarms.falseAlarmRate == null ? "—" : `${Math.round(alarms.falseAlarmRate * 100)}%`} hint={`${alarms.falseAlarms} of ${alarms.decided} decided`} />
        <Kpi label="Median time to acknowledge" value={secs(alarms.ackP50)} tone="text-mint" />
        <Kpi label="90th percentile ack time" value={secs(alarms.ackP90)} />
        <Kpi label="Missed ack deadline" value={alarms.ackMissed} tone={alarms.ackMissed ? "text-amber" : ""} />
        <Kpi label="Escalated" value={alarms.escalated} hint="Moved up the ladder" />
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <Panel title="By trigger">
          {alarms.byTrigger.length === 0 ? <Empty>No alarms in this period.</Empty> : (
            <ul className="space-y-2 text-sm">{alarms.byTrigger.map((t) => (
              <li key={t.trigger}><div className="flex justify-between"><span>{TRIGGER_LABEL[t.trigger as Trigger] ?? t.trigger}</span><span className="tabular text-snow/60">{t.n} · {t.falseAlarms} false · ack {secs(t.ackP50)}</span></div>
                <div className="mt-1 h-1.5 rounded bg-fg/5"><div className="h-1.5 rounded bg-gradient-to-r from-amber/70 to-alert" style={{ width: `${(t.n / maxTrig) * 100}%` }} /></div></li>
            ))}</ul>
          )}
        </Panel>
        <Panel title="Hotspots" hint="Alarms grouped by the nearest town.">
          {alarms.hotspots.length === 0 ? <Empty>No located alarms.</Empty> : (
            <table className="sc-table w-full text-sm"><thead><tr><th>Near</th><th>Alarms</th><th>High</th><th>Main trigger</th></tr></thead>
              <tbody>{alarms.hotspots.map((h) => { const top = Object.entries(h.triggers).sort((a, b) => b[1] - a[1])[0]; return (
                <tr key={h.town + h.state}><td>{h.town}<span className="text-snow/45">, {h.state}</span></td><td className="tabular">{h.n}</td><td className="tabular">{h.high}</td><td>{top ? TRIGGER_LABEL[top[0] as Trigger] ?? top[0] : "—"}</td></tr>); })}</tbody></table>
          )}
        </Panel>
      </div>

      <Panel title="Routes" className="mt-3">
        {trips.byRoute.length === 0 ? <Empty>No trips in this period.</Empty> : (
          <div className="overflow-x-auto"><table className="sc-table w-full text-sm"><thead><tr><th>Route</th>{scope === null && !operator && <th>Operator</th>}<th>Trips</th><th>Departed</th><th>On time</th><th>Avg delay</th><th>Cancelled</th><th>Revenue</th></tr></thead>
            <tbody>{trips.byRoute.map((r) => (
              <tr key={r.route + r.operator}><td>{r.route}</td>{scope === null && !operator && <td className="text-snow/70">{r.operator}</td>}<td className="tabular">{r.trips}</td><td className="tabular">{r.departed}</td><td className="tabular">{pct(r.onTime, r.departed)}</td><td className="tabular">{mins(r.avgDelayMin)}</td><td className="tabular">{r.cancelled}</td><td className="tabular">{formatNaira(r.revenueKobo)}</td></tr>
            ))}</tbody></table></div>
        )}
      </Panel>
      <div className="mt-6"><CardHeader icon="Banknote" title="Revenue by payment method" /></div>
      <Panel>
        {pay.length === 0 ? <Empty>No fares recorded in this period.</Empty> : (
          <ul className="space-y-1 text-sm">{pay.map((r) => (
            <li key={r.method} className="flex justify-between"><span className="capitalize">{r.method}</span><span className="tabular">{r.n} · {formatNaira(r.revenueKobo)}</span></li>
          ))}</ul>
        )}
      </Panel>
      <div className="mt-6"><CardHeader icon="ShieldCheck" title="Compliance" /></div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Score" value={`${comp.score}%`} tone={comp.score < 80 ? "text-amber" : "text-mint"} hint={`${comp.vehicles} vehicles · ${comp.drivers} drivers`} />
        <Kpi label="Expired insurance" value={comp.expiredInsurance} tone={comp.expiredInsurance ? "text-amber" : ""} />
        <Kpi label="Expired roadworthiness" value={comp.expiredRoadworthiness} tone={comp.expiredRoadworthiness ? "text-amber" : ""} />
        <Kpi label="Expired licences" value={comp.expiredLicenses} tone={comp.expiredLicenses ? "text-amber" : ""} />
        <Kpi label="Unverified driver NIN" value={comp.unverifiedDriverNin} tone={comp.unverifiedDriverNin ? "text-amber" : ""} />
        <Kpi label="Unverified passenger NIN" value={comp.unverifiedPassengerNin} tone={comp.unverifiedPassengerNin ? "text-amber" : ""} />
      </div>
      {comp.flags.length > 0 && (
        <Panel title="Flagged items" className="mt-3">
          <ul className="space-y-1 text-sm">{comp.flags.slice(0, 40).map((f, i) => (
            <li key={i} className="flex flex-wrap gap-2"><Badge tone="warn">{f.kind}</Badge><span>{f.subject}</span><span className="text-snow/50">{f.operator} · {f.detail}</span></li>
          ))}</ul>
        </Panel>
      )}
      <p className="mt-4 text-xs text-snow/40">Exports contain no passenger names, phone numbers or coordinates. Revenue CSV has trip totals and payment-method counts only. Every export is written to the audit log.</p>
    </AdminPage>
  );
}
