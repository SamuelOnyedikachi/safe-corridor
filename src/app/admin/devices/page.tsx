import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { AdminPage, Panel, Badge, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { revokeDevice, revokeDeviceAccount } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Signed-in devices" };

export default async function DevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin, "/admin/devices");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const org = sp.org ?? "";
  const now = new Date();

  const tenants = await db.select({ id: schema.tenants.id, name: schema.tenants.name }).from(schema.tenants).orderBy(schema.tenants.name);

  const devices = await db.select().from(schema.deviceSessions)
    .where(and(isNull(schema.deviceSessions.revokedAt), gt(schema.deviceSessions.expiresAt, now)))
    .orderBy(sql`${schema.deviceSessions.lastSeenAt} desc`);

  const ids = devices.map((d) => d.id);
  const links = ids.length
    ? await db.select({
      link: schema.deviceAccounts,
      user: schema.users,
    }).from(schema.deviceAccounts)
      .innerJoin(schema.users, eq(schema.users.id, schema.deviceAccounts.userId))
      .where(and(inArray(schema.deviceAccounts.deviceId, ids), isNull(schema.deviceAccounts.signedOutAt)))
    : [];

  const userIds = [...new Set(links.map((r) => r.user.id))];
  const mem = userIds.length
    ? await db.select({ userId: schema.memberships.userId, tenantId: schema.memberships.tenantId, tenantName: schema.tenants.name })
      .from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
      .where(inArray(schema.memberships.userId, userIds))
    : [];
  const orgsByUser = new Map<string, { tenantId: string; tenantName: string }[]>();
  for (const m of mem) orgsByUser.set(m.userId, [...(orgsByUser.get(m.userId) ?? []), { tenantId: m.tenantId, tenantName: m.tenantName }]);

  const byDevice = new Map<string, typeof links>();
  for (const row of links) byDevice.set(row.link.deviceId, [...(byDevice.get(row.link.deviceId) ?? []), row]);

  const ql = q.toLowerCase();
  const rows = devices.filter((d) => {
    const acc = byDevice.get(d.id) ?? [];
    if (org && !acc.some((a) => (orgsByUser.get(a.user.id) ?? []).some((o) => o.tenantId === org))) return false;
    if (!ql) return true;
    return acc.some((a) => a.user.displayName.toLowerCase().includes(ql) || a.user.username.toLowerCase().includes(ql) || (a.user.email ?? "").toLowerCase().includes(ql));
  });

  return (
    <AdminPage v={v} active="/admin/devices" title="Signed-in devices" wide>
      <Panel title="Current devices" hint="Live sessions">
        <form className="mb-4 flex flex-wrap gap-2">
          <input name="q" defaultValue={q} placeholder="Name, username or email" className="dark-field !w-56 !py-1" />
          <select name="org" defaultValue={org} className="dark-field !w-52 !py-1">
            <option value="">All organisations</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button className="btn btn-ghost btn-sm">Filter</button>
        </form>
        {rows.length === 0 ? <Empty>No signed-in devices match.</Empty> : (
          <ul className="divide-y divide-fg/5">
            {rows.map((d) => {
              const acc = byDevice.get(d.id) ?? [];
              return (
                <li key={d.id} className="py-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {acc.length} account{acc.length === 1 ? "" : "s"}
                        <span className="ml-2 text-xs font-normal text-snow/45">last seen {fmtWat(d.lastSeenAt)} WAT</span>
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-snow/35">{d.id.slice(0, 8)} · expires {fmtWat(d.expiresAt)}</p>
                      <ul className="mt-2 space-y-1.5">
                        {acc.map((a) => {
                          const orgs = orgsByUser.get(a.user.id) ?? [];
                          const current = d.activeUserId === a.user.id;
                          return (
                            <li key={a.link.id} className="flex flex-wrap items-center gap-2 text-sm">
                              <span className="font-medium">{a.user.displayName}</span>
                              <span className="text-snow/45">@{a.user.username}</span>
                              {current && <Badge tone="info">active</Badge>}
                              <span className="text-xs text-snow/40">{orgs.map((o) => o.tenantName).slice(0, 2).join(" · ")}</span>
                              <ActionForm action={revokeDeviceAccount.bind(null, d.id, a.user.id)} compact confirm={`Sign @${a.user.username} out of this device? Other accounts on it stay signed in.`}>
                                <button className="btn btn-ghost btn-sm">Sign out this account</button>
                              </ActionForm>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    <ActionForm action={revokeDevice.bind(null, d.id)} confirm="Sign out every account on this device?">
                      <button className="btn btn-alert btn-sm">Revoke device</button>
                    </ActionForm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </AdminPage>
  );
}
