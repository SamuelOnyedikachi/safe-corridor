import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { fitPage } from "@/lib/paging";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { isSuper } from "@/lib/permissions";
import { AMBULANCE_STEPS, AMBULANCE_STEP_LABEL, getAmbulanceVerification } from "@/lib/settings";
import { AdminPage, Panel, Badge, Field, Empty, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { changeStatus, saveAmbulanceVerification, toggleCheck, verify } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ambulance providers" };
const TONE: Record<string, "ok" | "warn" | "bad" | "mute"> = { verified: "ok", pending: "warn", rejected: "bad", suspended: "bad" };

/** Super admin: the ambulance verification queue (applications from /ambulance/join), checks, documents and verified providers. */
export default async function AmbulancesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer(isSuper, "/admin/ambulances");
  const sp = await searchParams;
  const { status = "pending" } = sp;
  const paging = await pagingFor(v, sp);
  const st = ["pending", "verified", "rejected", "suspended"].includes(status) ? status : "pending";
  const [all, cfg] = await Promise.all([
    db.select({ status: schema.ambulanceProviders.status }).from(schema.ambulanceProviders),
    getAmbulanceVerification(),
  ]);
  const stTotal = all.filter((x) => x.status === st).length;
  const pg = fitPage(paging, stTotal);
  const rows = await db.select().from(schema.ambulanceProviders).where(eq(schema.ambulanceProviders.status, st)).orderBy(desc(schema.ambulanceProviders.createdAt)).limit(pg.size).offset(pg.offset);
  const docs = rows.length ? await db.select({ id: schema.ambulanceDocuments.id, providerId: schema.ambulanceDocuments.providerId, name: schema.ambulanceDocuments.name, size: schema.ambulanceDocuments.size, label: schema.ambulanceDocuments.label })
    .from(schema.ambulanceDocuments).where(inArray(schema.ambulanceDocuments.providerId, rows.map((r) => r.id))) : [];
  const n = (s: string) => all.filter((x) => x.status === s).length;
  return (
    <AdminPage v={v} active="/admin/ambulances" title="Ambulance providers">
      <div className="mb-4 flex flex-wrap gap-2">
        {["pending", "verified", "suspended", "rejected"].map((s) => <a key={s} href={`?status=${s}`} className={`btn btn-sm ${st === s ? "btn-mint" : "btn-ghost"}`}>{s[0].toUpperCase() + s.slice(1)} · {n(s)}</a>)}
        <a href="/ambulance/join" className="btn btn-ghost btn-sm ml-auto" target="_blank">Open the public form</a>
      </div>
      <Panel title="Verification checks" info={{ text: "All checks optional by default. Required checks must be ticked before Verify works.", doc: "ambulances#verification" }} className="mb-4">
        <ActionForm action={saveAmbulanceVerification} className="grid gap-3 sm:grid-cols-4">
          {AMBULANCE_STEPS.map((k) => (
            <Field key={k} label={AMBULANCE_STEP_LABEL[k]}><select name={k} defaultValue={cfg[k]} className="dark-field"><option value="off">Off</option><option value="optional">Optional</option><option value="required">Required</option></select></Field>
          ))}
          <div className="sm:col-span-4"><button className="btn btn-mint btn-sm">Save checks</button></div>
        </ActionForm>
      </Panel>
      <Panel title={`${rows.length} ${st}`}>
        {rows.length === 0 ? <Empty>No {st} providers.</Empty> : (
          <div className="divide-y divide-line">
            {rows.map((p) => (
              <details key={p.id} className="sc-row py-3" open={st === "pending" && rows.length <= 3} data-testid="ambulance-row">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{p.orgName}</span><Badge>{p.providerType === "government" ? "Government" : "Private"}</Badge><Badge tone={TONE[p.status]}>{p.status}</Badge>
                  {p.isDemo && <Badge tone="warn">Sample</Badge>}
                  <span className="ml-auto text-xs text-snow/50">{[p.baseLga, p.baseState].filter(Boolean).join(", ")} · {p.units} unit{p.units === 1 ? "" : "s"} · {p.is24h ? "24 h" : p.hours} · applied {fmtWat(p.createdAt)} WAT</span>
                </summary>
                <div className="mt-3 grid gap-4 lg:grid-cols-2">
                  <div className="space-y-1 text-sm text-snow/75">
                    <p>Contact: <b>{p.contactName}</b> · {p.contactEmail}</p>
                    <p>Phones: {p.phones.map((ph) => <a key={ph} href={`tel:${ph}`} className="mr-2 underline">{ph}</a>)}</p>
                    <p>Base: {p.baseAddress ?? "—"} · {p.baseLat.toFixed(4)}, {p.baseLon.toFixed(4)} · covers {p.coverageKm} km</p>
                    <p>Highways: {p.highways ?? "—"}</p>
                    <p>Licence / registration: {p.licenceNo ?? "—"}</p>
                    <p>Documents: {docs.filter((d) => d.providerId === p.id).map((d) => <a key={d.id} href={`/api/admin/ambulance-doc/${d.id}`} className="mr-2 underline">{d.name} ({Math.round(d.size / 1024)} KB)</a>)}{!docs.some((d) => d.providerId === p.id) && "none uploaded"}</p>
                    {p.rejectReason && <p className="text-alert">Reason: {p.rejectReason}</p>}
                  </div>
                  <div className="space-y-2">
                    {AMBULANCE_STEPS.filter((k) => cfg[k] !== "off").map((k) => (
                      <ActionForm key={k} action={toggleCheck.bind(null, p.id, k)} className="flex items-center gap-2 text-sm" compact>
                        <label className="flex flex-1 items-center gap-2"><input type="checkbox" name="done" defaultChecked={!!p.checks[k]} />{AMBULANCE_STEP_LABEL[k]}{cfg[k] === "required" && <span className="text-amber"> (required)</span>}</label>
                        {p.checks[k] && <span className="text-xs text-snow/45">{fmtWat(new Date(p.checks[k].at))}</span>}
                        <button className="btn btn-ghost btn-sm">Save</button>
                      </ActionForm>
                    ))}
                    <div className="flex flex-wrap gap-2 pt-2">
                      {p.status !== "verified" && <ActionForm action={verify.bind(null, p.id)} compact><button className="btn btn-mint btn-sm" data-testid="ambulance-verify">Verify</button></ActionForm>}
                      {p.status === "verified" && <ActionForm action={changeStatus.bind(null, p.id, "suspended")} className="flex gap-2" compact><input name="reason" placeholder="Reason" className="dark-field !py-1" /><button className="btn btn-ghost btn-sm !text-alert">Suspend</button></ActionForm>}
                      {p.status === "pending" && <ActionForm action={changeStatus.bind(null, p.id, "rejected")} className="flex gap-2" compact><input name="reason" placeholder="Reason" className="dark-field !py-1" /><button className="btn btn-ghost btn-sm !text-alert">Reject</button></ActionForm>}
                      {(p.status === "rejected" || p.status === "suspended") && <ActionForm action={changeStatus.bind(null, p.id, "pending")} compact><button className="btn btn-ghost btn-sm">Back to pending</button></ActionForm>}
                    </div>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
        <Pagination total={stTotal} page={pg.page} size={pg.size} className="mt-3" />
      </Panel>
    </AdminPage>
  );
}
