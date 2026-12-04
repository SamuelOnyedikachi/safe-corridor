import Link from "next/link";
import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canSeeDashboard } from "@/lib/permissions";
import { AdminPage, Panel, Badge, StatCard } from "@/components/admin/ui";
import { periodOf, tripReport, alarmReport, reportScope as scopeOf } from "@/lib/reports";
import { complianceReport } from "@/lib/compliance";
import { ZONE_LABEL, ZONES } from "@/lib/zones";
import { formatNaira } from "@/lib/money";
import { lagosDate } from "@/lib/schedules";

export const dynamic = "force-dynamic";
export const metadata = { title: "Operations dashboard" };

export default async function DashboardPage() {
  const v = await requireViewer((x) => canSeeDashboard(x), "/dashboard");
  const scope = scopeOf(v);
  const today = lagosDate(new Date());
  const p = periodOf(today, today);
  const month = periodOf(today.slice(0, 8) + "01", today);
  const [trips, alarms, comp, parkZones, activeTrips, openInc] = await Promise.all([
    tripReport(scope, p),
    alarmReport(scope, p),
    complianceReport(scope),
    db.execute<{ zone: string | null; n: number }>(sql`select coalesce(zone, '—') as zone, count(*)::int as n from parks where active = true group by 1 order by 1`),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.trips).then(() => db.execute<{ n: number }>(sql`select count(*)::int as n from trips where status in ('boarding','departed') ${scope === null ? sql`` : scope.length ? sql`and tenant_id in (${sql.join(scope.map((s) => sql`${s}::uuid`), sql`, `)})` : sql`and false`}`)),
    db.execute<{ n: number }>(sql`select count(*)::int as n from incidents where status in ('open','acknowledged','confirmed') ${scope === null ? sql`` : scope.length ? sql`and tenant_id in (${sql.join(scope.map((s) => sql`${s}::uuid`), sql`, `)})` : sql`and false`}`),
  ]);
  const monthTrips = await tripReport(scope, month);
  const active = Number(activeTrips[0]?.n ?? 0);
  const open = Number(openInc[0]?.n ?? 0);
  const zoneMap = new Map(parkZones.map((z) => [z.zone, z.n]));
  return (
    <AdminPage v={v} active="/dashboard" title="Operations dashboard" subtitle={`${today} · Africa/Lagos`} wide
      actions={<div className="flex gap-2"><Link href="/control" className="btn btn-ghost btn-sm">Control room</Link><Link href="/reports" className="btn btn-ghost btn-sm">Reports</Link></div>}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi icon="Activity" label="Active trips" value={active} href="/control" />
        <Kpi icon="Siren" label="Open alerts" value={open} href="/control" tone={open ? "text-amber" : ""} />
        <Kpi icon="CalendarClock" label="Departures today" value={trips.trips} hint={`${trips.departed} left · ${trips.onTime} on time`} />
        <Kpi icon="Timer" label="On-time today" value={trips.departed ? `${Math.round((trips.onTime / trips.departed) * 100)}%` : "—"} />
        <Kpi icon="ShieldCheck" label="Compliance" value={`${comp.score}%`} hint={comp.flags.length ? `${comp.flags.length} flag(s)` : "All clear"} tone={comp.score < 80 ? "text-amber" : "text-mint"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel icon="Clock" title="Today" hint="This Lagos day">
          <ul className="space-y-1 text-sm">
            <li className="flex justify-between"><span>Passengers boarded</span><span className="tabular">{trips.passengers}</span></li>
            <li className="flex justify-between"><span>Revenue recorded</span><span className="tabular">{formatNaira(trips.revenueKobo)}</span></li>
            <li className="flex justify-between"><span>Alarms</span><span className="tabular">{alarms.alarms} · {alarms.falseAlarms} false</span></li>
            <li className="flex justify-between"><span>This month's trips</span><span className="tabular">{monthTrips.trips}</span></li>
          </ul>
        </Panel>
        <Panel icon="MapPinned" title="Parks by zone">
          <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {ZONES.map((z) => (
              <li key={z} className="rounded-lg bg-fg/5 p-3"><div className="text-lg font-semibold tabular">{zoneMap.get(z) ?? 0}</div><div className="text-xs text-snow/50">{ZONE_LABEL[z]}</div></li>
            ))}
          </ul>
        </Panel>
      </div>
      <Panel icon="ShieldCheck" title="Compliance flags" hint="Expired documents and unverified NIN" right={<Link href="/reports" className="text-xs text-mint">Full report</Link>}>
        {comp.flags.length === 0 ? <p className="text-sm text-snow/50">Nothing flagged.</p> : (
          <ul className="space-y-1 text-sm">{comp.flags.slice(0, 12).map((f, i) => (
            <li key={i} className="flex flex-wrap gap-2"><Badge tone="warn">{f.kind}</Badge><span>{f.subject}</span><span className="text-snow/50">{f.operator} · {f.detail}</span></li>
          ))}</ul>
        )}
      </Panel>
    </AdminPage>
  );
}

function Kpi({ icon, label, value, hint, href, tone = "" }: { icon: string; label: string; value: string | number; hint?: string; href?: string; tone?: string }) {
  const inner = <StatCard icon={icon} label={label} value={value} hint={hint} tone={tone} />;
  return href ? <Link href={href}>{inner}</Link> : inner;
}
