import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { StaffHeader } from "@/components/StaffHeader";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit log" };
const fmt = (d: Date) => new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Africa/Lagos" }).format(d);

export default async function AuditPage() {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/audit");
  const rows = await db.select({ a: schema.auditLog, who: schema.users.displayName }).from(schema.auditLog).leftJoin(schema.users, eq(schema.users.id, schema.auditLog.actorUserId)).orderBy(desc(schema.auditLog.id)).limit(300);
  return (
    <div className="min-h-screen"><StaffHeader v={v} active="/admin/audit" dark={false} />
      <main className="mx-auto max-w-5xl p-5"><div className="card overflow-x-auto">
        <table className="w-full text-sm"><thead className="bg-black/[.03] text-left text-xs uppercase tracking-wider text-ink/50"><tr><th className="p-3">When (WAT)</th><th className="p-3">Who</th><th className="p-3">Action</th><th className="p-3">Entity</th><th className="p-3">Reason</th><th className="p-3">IP</th></tr></thead>
          <tbody>{rows.map(({ a, who }) => <tr key={a.id} className="border-t border-black/5"><td className="p-3 tabular">{fmt(a.at)}</td><td className="p-3">{who ?? "—"}</td><td className="p-3 font-medium">{a.action.replace(/_/g, " ")}</td><td className="p-3 text-ink/60">{a.entity} {a.entityId?.slice(0, 8)}</td><td className="p-3 text-ink/60">{a.reason}</td><td className="p-3 text-ink/50">{a.ip}</td></tr>)}</tbody>
        </table></div></main>
    </div>
  );
}
