import { and, desc, eq, ilike, lt, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { AdminPage, Panel, Empty, Badge } from "@/components/admin/ui";
import { aiOn } from "@/lib/ai/config";
import { searchAudit } from "@/lib/ai/search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit log" };
const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; before?: string; ask?: string }> }) {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/audit");
  const { q = "", before, ask = "" } = await searchParams;
  const askOn = await aiOn("nlSearch");
  const asked = askOn && ask.trim() ? await searchAudit(ask.trim().slice(0, 200), { userId: v.user.id, key: `u:${v.user.id}`, kind: "staff" }) : null;
  const conds: SQL[] = [];
  if (q) conds.push(ilike(schema.auditLog.action, `%${q.replace(/\s+/g, "_")}%`));
  if (before && /^\d+$/.test(before)) conds.push(lt(schema.auditLog.id, Number(before)));
  const rows = await db.select({ a: schema.auditLog, who: schema.users.displayName }).from(schema.auditLog).leftJoin(schema.users, eq(schema.users.id, schema.auditLog.actorUserId)).where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.auditLog.id)).limit(300);
  if (asked) rows.splice(0, rows.length, ...asked.rows.map((r) => ({ a: r.a, who: r.username })));
  const last = rows[rows.length - 1]?.a.id;
  return (
    <AdminPage v={v} active="/admin/audit" title="Audit log" subtitle="Every sign-in, admin change, export and manifest view. Times in WAT." wide
      actions={<form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Action, e.g. password reset" className="dark-field !w-56 !py-1" /><button className="btn btn-ghost btn-sm">Filter</button><a href="/api/reports/audit.csv" className="btn btn-ghost btn-sm">CSV</a></form>}>
      {askOn && (
        <Panel title="Ask in plain words" hint="The AI turns your words into filters (actions, person, period). Check the filters it used.">
          <form className="flex gap-2"><input name="ask" defaultValue={ask} placeholder="e.g. who viewed manifests yesterday" className="dark-field flex-1" /><button className="btn btn-mint btn-sm">Ask</button>{asked && <a href="/admin/audit" className="btn btn-ghost btn-sm">Clear</a>}</form>
          {asked && <div className="mt-2 flex flex-wrap gap-1.5" data-ai="audit-filters"><span className="ai-pill">AI</span>{[...asked.f.actions.map((a) => `action: ${a}`), asked.f.actor ? `person: ${asked.f.actor}` : null, asked.f.sinceDays ? `last ${asked.f.sinceDays} days` : null].filter(Boolean).map((c) => <Badge key={c} tone="info">{c}</Badge>)}{!asked.ai && <span className="text-xs text-snow/50">(keyword rules)</span>}</div>}
        </Panel>
      )}
      <Panel>
        {rows.length === 0 ? <Empty>No entries.</Empty> : (
          <div className="overflow-x-auto"><table className="sc-table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Detail</th><th>IP</th></tr></thead>
            <tbody>{rows.map(({ a, who }) => <tr key={a.id}><td className="whitespace-nowrap tabular">{fmt(a.at)}</td><td>{who ?? "—"}</td><td className="font-medium">{a.action.replace(/_/g, " ")}</td><td className="text-snow/55">{a.entity} {a.entityId?.slice(0, 8)}</td><td className="max-w-[360px] break-words text-snow/55">{a.reason}</td><td className="text-snow/45">{a.ip}</td></tr>)}</tbody>
          </table></div>
        )}
        {rows.length === 300 && last && <a href={`/admin/audit?${new URLSearchParams({ q, before: String(last) })}`} className="mt-3 inline-block text-sm underline">Older entries →</a>}
      </Panel>
    </AdminPage>
  );
}
