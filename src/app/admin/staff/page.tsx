import { and, asc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { Pagination } from "@/components/ui/Pagination";
import { DrillNumber } from "@/components/ui/Drill";
import { pagingFor } from "@/lib/paging.server";
import { fitPage } from "@/lib/paging";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { adminTenantIds, canAdminister, canAssignRole, canManageUser, ROLES_FOR_TYPE, type TenantType } from "@/lib/permissions";
import { AdminPage, Panel, Badge, Field, Empty, ROLE_LABEL, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import type { Role } from "@/lib/auth";
import { addRole, createStaff, removeRole, resetStaffPassword, setStaffStatus, resetStaff2fa, updateStaff, setDemoAccounts } from "../actions";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff accounts" };

export default async function StaffPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer(canAdminister, "/admin/staff");
  const scope = adminTenantIds(v);
  const sp = await searchParams;
  const { q = "", org = "", role = "", status = "" } = sp;
  const paging = await pagingFor(v, sp);
  const tenants = await db.select().from(schema.tenants).where(scope === null ? undefined : inArray(schema.tenants.id, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"])).orderBy(asc(schema.tenants.name));
  const tenantIds = tenants.map((t) => t.id);
  const conds: SQL[] = [];
  if (scope !== null || org) {
    const ids = org && tenantIds.includes(org) ? [org] : tenantIds;
    conds.push(inArray(schema.users.id, db.selectDistinct({ id: schema.memberships.userId }).from(schema.memberships).where(inArray(schema.memberships.tenantId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]))));
  }
  if (role) conds.push(inArray(schema.users.id, db.selectDistinct({ id: schema.memberships.userId }).from(schema.memberships).where(eq(schema.memberships.role, role as Role))));
  else conds.push(inArray(schema.users.id, db.selectDistinct({ id: schema.memberships.userId }).from(schema.memberships).where(inArray(schema.memberships.role, ["owner_admin", "control_operator", "park_clerk", "agency_officer", "central_operator", "corridor_admin", "park_manager", "finance"]))));
  if (status) conds.push(eq(schema.users.status, status));
  if (sp.demo === "1" && v.isSuperAdmin) conds.push(eq(schema.users.isDemo, true));
  if (q) conds.push(or(ilike(schema.users.displayName, `%${q}%`), ilike(schema.users.username, `%${q}%`))!);
  const [{ n: totalUsers } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.users).where(and(...conds));
  const pg = fitPage(paging, totalUsers);
  const users = await db.select().from(schema.users).where(and(...conds)).orderBy(asc(schema.users.displayName)).limit(pg.size).offset(pg.offset);
  const mem = users.length ? await db.select({ m: schema.memberships, t: schema.tenants }).from(schema.memberships).innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId)).where(inArray(schema.memberships.userId, users.map((u) => u.id))) : [];
  const byUser = new Map<string, typeof mem>();
  for (const x of mem) byUser.set(x.m.userId, [...(byUser.get(x.m.userId) ?? []), x]);
  const assignable = tenants.flatMap((t) => (ROLES_FOR_TYPE[t.type as TenantType] ?? []).filter((r) => r !== "driver" && canAssignRole(v, { id: t.id, type: t.type as TenantType }, r)).map((r) => ({ value: `${t.id}|${r}`, label: `${ROLE_LABEL[r]} · ${t.name}`, tenantId: t.id, role: r })));

  const [demo] = v.isSuperAdmin ? await db.select({ total: sql<number>`count(*)::int`, active: sql<number>`count(*) filter (where ${schema.users.status} = 'active')::int` }).from(schema.users).where(eq(schema.users.isDemo, true)) : [null];
  return (
    <AdminPage v={v} active="/admin/staff" title="Staff accounts" wide>
      {demo && demo.total > 0 && (
        <Panel title="Sample accounts" hint={<span><DrillNumber href="/admin/staff?demo=1&status=active">{demo.active}</DrillNumber> of <DrillNumber href="/admin/staff?demo=1">{demo.total}</DrillNumber> active</span>}>
          <div className="flex flex-wrap gap-2" data-testid="demo-accounts">
            {demo.active > 0 && <ActionForm action={setDemoAccounts} confirm={`Disable all ${demo.active} active sample accounts?`}><input type="hidden" name="state" value="suspended" /><button className="btn btn-alert btn-sm">Disable all sample accounts</button></ActionForm>}
            {demo.active < demo.total && <ActionForm action={setDemoAccounts}><input type="hidden" name="state" value="active" /><button className="btn btn-mint btn-sm">Enable sample accounts</button></ActionForm>}
          </div>
        </Panel>
      )}
      <Panel title="New staff account">
        <ActionForm action={createStaff} resetOnOk className="grid gap-3 sm:grid-cols-8">
          <Field label="Full name" className="sm:col-span-2"><input name="displayName" required className="dark-field" /></Field>
          <Field label="Username"><input name="username" required autoComplete="off" className="dark-field" /></Field>
          <Field label="Email (optional)"><input name="email" type="email" className="dark-field" /></Field>
          <Field label="Phone (optional)"><input name="phone" className="dark-field" /></Field>
          <Field label="Role and organisation" className="sm:col-span-2">
            <RolePicker options={assignable} />
          </Field>
          <div className="sm:col-span-6"><button className="btn btn-mint btn-sm">Create account</button></div>
        </ActionForm>
      </Panel>

      <Panel title={`${totalUsers} account${totalUsers === 1 ? "" : "s"}`} right={
        <form className="flex flex-wrap gap-2">
          <input name="q" defaultValue={q} placeholder="Name or username" className="dark-field !w-44 !py-1" />
          <select name="org" defaultValue={org} className="dark-field !w-44 !py-1"><option value="">All organisations</option>{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select name="role" defaultValue={role} className="dark-field !w-40 !py-1"><option value="">All staff roles</option>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select name="status" defaultValue={status} className="dark-field !w-32 !py-1"><option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option></select>
          <button className="btn btn-ghost btn-sm">Filter</button>
        </form>}>
        {users.length === 0 ? <Empty>No accounts match.</Empty> : (
          <ul className="divide-y divide-fg/5">
            {users.map((u) => {
              const ms = byUser.get(u.id) ?? [];
              const manage = canManageUser(v, { id: u.id, isSuperAdmin: u.isSuperAdmin, memberships: ms.map((x) => ({ tenantId: x.m.tenantId })) });
              return (
                <li key={u.id}>
                  <details className="sc-row group">
                    <summary className="flex flex-wrap items-center gap-2 py-2.5">
                      <span className="font-medium">{u.displayName}</span><span className="text-sm text-snow/45">@{u.username}</span>{u.isDemo && <Badge tone="mute">sample</Badge>}
                      {u.isSuperAdmin && <Badge tone="info">super admin</Badge>}
                      {u.status !== "active" && <Badge tone="bad">{u.status}</Badge>}
                      {u.mustChangePassword && <Badge tone="warn">temp password</Badge>}
                      <span className="flex flex-wrap gap-1">{ms.map((x) => <Badge key={x.m.id}>{ROLE_LABEL[x.m.role]} · {x.t.name}</Badge>)}</span>
                      <span className="ml-auto text-xs text-snow/40">last sign-in {fmtWat(u.lastLoginAt)} WAT</span>
                      <span className="text-xs text-snow/40 group-open:rotate-180">▾</span>
                    </summary>
                    <div className="grid gap-4 pb-4 pt-1 lg:grid-cols-3">
                      {manage ? (
                        <>
                          <ActionForm action={updateStaff.bind(null, u.id)} className="grid gap-2 rounded-lg bg-fg/5 p-3">
                            <p className="text-xs font-medium text-snow/60">Details</p>
                            <input name="displayName" defaultValue={u.displayName} className="dark-field" />
                            <input name="email" type="email" defaultValue={u.email ?? ""} placeholder="Email" className="dark-field" />
                            <input name="phone" defaultValue={u.phone ?? ""} placeholder="Phone" className="dark-field" />
                            <button className="btn btn-ghost btn-sm justify-self-start">Save</button>
                          </ActionForm>
                          <div className="grid content-start gap-2 rounded-lg bg-fg/5 p-3">
                            <p className="text-xs font-medium text-snow/60">Roles</p>
                            {ms.map((x) => (
                              <ActionForm key={x.m.id} action={removeRole.bind(null, x.m.id)} compact confirm={`Remove ${ROLE_LABEL[x.m.role]} at ${x.t.name}?`} className="flex items-center gap-2 text-sm">
                                <span className="flex-1">{ROLE_LABEL[x.m.role]} · {x.t.name}</span><button className="btn btn-ghost btn-sm">Remove</button>
                              </ActionForm>
                            ))}
                            <ActionForm action={addRole.bind(null, u.id)} className="flex gap-2"><RolePicker options={assignable} /><button className="btn btn-ghost btn-sm">Add</button></ActionForm>
                          </div>
                          <div className="grid content-start gap-2 rounded-lg bg-fg/5 p-3">
                            <p className="text-xs font-medium text-snow/60">Access</p>
                            <ActionForm action={resetStaffPassword.bind(null, u.id)} confirm={`Issue a new temporary password for @${u.username}?`}><button className="btn btn-ghost btn-sm">Reset password</button></ActionForm>
                            {u.status === "active" ? (
                              <ActionForm action={setStaffStatus.bind(null, u.id, "suspended")} confirm={`Suspend @${u.username}?`} className="flex gap-2"><input name="reason" placeholder="Reason" className="dark-field !py-1" /><button className="btn btn-alert btn-sm">Suspend</button></ActionForm>
                            ) : (
                              <ActionForm action={setStaffStatus.bind(null, u.id, "active")} className="flex gap-2"><input name="reason" placeholder="Reason" className="dark-field !py-1" /><button className="btn btn-mint btn-sm">Reactivate</button></ActionForm>
                            )}
                            <Reset2faSlot userId={u.id} enabled={!!u.totpEnabledAt} superAdmin={v.isSuperAdmin} />
                          </div>
                        </>
                      ) : <p className="text-sm text-snow/50 lg:col-span-3">{u.id === v.user.id ? "This is you. Use My account to change your own details." : u.isSuperAdmin ? "Managed from the server environment." : "Works for another organisation; super admin only."}</p>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
        <Pagination total={totalUsers} page={pg.page} size={pg.size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}

function RolePicker({ options }: { options: { value: string; label: string; tenantId: string; role: string }[] }) {
  return (
    <select name="pick" required className="dark-field" defaultValue="">
      <option value="" disabled>Choose…</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Super admin: clear a lost authenticator. */
function Reset2faSlot({ userId, enabled, superAdmin }: { userId: string; enabled: boolean; superAdmin: boolean }) {
  if (!enabled) return null;
  if (!superAdmin) return <span className="self-center text-xs text-snow/45">Two-step on.</span>;
  return (
    <ActionForm action={resetStaff2fa.bind(null, userId)} confirm="Clear their two-step sign-in and sign them out?" className="flex gap-2">
      <input name="reason" required placeholder="Reason (lost phone…)" className="dark-field !py-1" />
      <button className="btn btn-ghost btn-sm">Reset two-step</button>
    </ActionForm>
  );
}
