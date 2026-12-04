import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canAdminTenant, canAdminister } from "@/lib/permissions";
import { settingsOf } from "@/lib/rules";
import { getSettings, getVerificationSettings } from "@/lib/settings";
import { AGENCY_KINDS } from "@/lib/agency";
import { AdminPage, Panel, Badge, Field, ROLE_LABEL, TYPE_LABEL } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { saveTenantRules, setOrgStatus, updateOrg, saveAgencyProfile } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Organisation" };

export default async function OrgPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const v = await requireViewer(canAdminister, `/admin/orgs/${id}`);
  if (!canAdminTenant(v, id)) notFound();
  const pmin = (await getVerificationSettings()).minLevel;
  const [t] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, id));
  if (!t) notFound();
  const [staff, ps] = await Promise.all([
    db.select({ u: schema.users, role: schema.memberships.role }).from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId)).where(eq(schema.memberships.tenantId, id)).orderBy(asc(schema.users.displayName)),
    getSettings(),
  ]);
  const s = settingsOf(t.settings, ps.defaultAckSeconds);
  const operator = t.type !== "agency" && t.type !== "platform";
  return (
    <AdminPage v={v} active="/admin/orgs" title={t.name} subtitle={<>{TYPE_LABEL[t.type]} · {t.state ?? "no state"} · {t.status === "active" ? "active" : "suspended"} <Link href="/admin/orgs" className="ml-2 underline">All organisations</Link></>}
      actions={operator ? <Link href={`/console?t=${t.id}`} className="btn btn-ghost btn-sm">Fleet, routes and parks →</Link> : undefined}>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Details">
          <ActionForm action={updateOrg.bind(null, t.id)} className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" className="sm:col-span-2"><input name="name" defaultValue={t.name} required className="dark-field" /></Field>
            <Field label="State"><input name="state" defaultValue={t.state ?? ""} className="dark-field" /></Field>
            <Field label="Duty phone (gets escalation SMS)"><input name="phone" defaultValue={t.phone ?? ""} className="dark-field" /></Field>
            {operator && (
              <Field label="Who answers this operator's alarms" className="sm:col-span-2">
                <select name="controlRoom" defaultValue={t.controlRoom} className="dark-field">
                  <option value="auto">Auto: own room if it has control operators, else central</option>
                  <option value="own">Its own control room</option>
                  <option value="central">The central 24/7 room</option>
                </select>
              </Field>
            )}
            <div className="sm:col-span-2"><button className="btn btn-mint btn-sm">Save details</button></div>
          </ActionForm>
        </Panel>
        {operator && (
          <Panel title="Alarm rules" hint={`Platform default ack timer: ${ps.defaultAckSeconds} s. Changes apply to the next alarm.`}>
            <ActionForm action={saveTenantRules.bind(null, t.id)} className="grid gap-3 sm:grid-cols-3">
              <Field label="Acknowledge within (s)"><input name="ackSeconds" type="number" defaultValue={s.ackSeconds} className="dark-field" /></Field>
              <Field label="Long stop alarm (min)"><input name="longStopMin" type="number" defaultValue={s.longStopMin} className="dark-field" /></Field>
              <Field label="Silence alarm (min)"><input name="signalLossMin" type="number" defaultValue={s.signalLossMin} className="dark-field" /></Field>
              <Field label="Off-route buffer (m)"><input name="deviationM" type="number" defaultValue={s.deviationM} className="dark-field" /></Field>
              <Field label="Min. passenger verification"><select name="minVerification" defaultValue={s.minVerification} className="dark-field">{[0, 1, 2, 3].filter((n) => n >= pmin).map((n) => <option key={n} value={n}>L{n}</option>)}</select><span className="mt-1 block text-[11px] text-snow/40">Platform minimum L{pmin}; you can raise it here.</span></Field>
              <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="blockExpiredDocs" defaultChecked={s.blockExpiredDocs} className="mt-1 accent-[#3DDC97]" /> Block departure and scheduled-trip creation when insurance, roadworthiness or the driver's licence has expired.</label>
              <div className="flex items-end"><button className="btn btn-mint btn-sm">Save rules</button></div>
            </ActionForm>
          </Panel>
        )}
        {t.type === "agency" && v.isSuperAdmin && (
          <Panel title="Agency alert feed" hint="High-severity incidents of the matching kind, in the covered states, are shared with this agency automatically (incident-scoped).">
            <ActionForm action={saveAgencyProfile.bind(null, t.id)} className="grid gap-3 sm:grid-cols-3">
              <Field label="Agency kind"><select name="agencyKind" defaultValue={t.agencyKind ?? ""} className="dark-field"><option value="">Not set (no automatic feed)</option>{Object.entries(AGENCY_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="States covered (comma-separated, blank = national)"><input name="coverageStates" defaultValue={(t.coverageStates ?? []).join(", ")} className="dark-field" placeholder="FCT, Kogi, Niger" /></Field>
              <div className="flex items-end"><button className="btn btn-mint btn-sm">Save</button></div>
            </ActionForm>
          </Panel>
        )}
        <Panel title={`People (${staff.length})`} right={<Link href={`/admin/staff?org=${t.id}`} className="text-xs underline">Manage on Staff accounts</Link>}>
          <ul className="divide-y divide-white/5 text-sm">
            {staff.slice(0, 30).map(({ u, role }) => (
              <li key={u.id + role} className="flex items-center gap-2 py-2"><span className="font-medium">{u.displayName}</span><span className="text-snow/45">@{u.username}</span><span className="ml-auto"><Badge tone={u.status === "active" ? "mute" : "bad"}>{ROLE_LABEL[role]}{u.status !== "active" ? ` · ${u.status}` : ""}</Badge></span></li>
            ))}
            {staff.length === 0 && <li className="py-3 text-snow/45">Nobody yet.</li>}
          </ul>
        </Panel>
        {v.isSuperAdmin && t.type !== "platform" && (
          <Panel title={t.status === "active" ? "Suspend organisation" : "Reactivate organisation"} hint="Suspension removes its staff's access to it; trips and records are kept.">
            {t.status === "active" ? (
              <ActionForm action={setOrgStatus.bind(null, t.id, "suspended")} confirm={`Suspend ${t.name}? Its staff lose access until you reactivate it.`} className="flex flex-wrap gap-2">
                <input name="reason" placeholder="Reason (kept in the audit log)" className="dark-field !w-auto flex-1" /><button className="btn btn-alert btn-sm">Suspend</button>
              </ActionForm>
            ) : (
              <ActionForm action={setOrgStatus.bind(null, t.id, "active")} className="flex gap-2"><input name="reason" placeholder="Reason" className="dark-field !w-auto flex-1" /><button className="btn btn-mint btn-sm">Reactivate</button></ActionForm>
            )}
          </Panel>
        )}
      </div>
    </AdminPage>
  );
}
