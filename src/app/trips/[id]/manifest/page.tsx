import { Pagination } from "@/components/ui/Pagination";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import { InfoTip } from "@/components/ui/Tooltip";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canApproveManifestRequest } from "@/lib/permissions";
import { levelInfo, checksDone } from "@/lib/verification";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { manifestContext, maskPassengerRow } from "@/lib/manifestAccess";
import { RevealField } from "@/components/manifest/RevealField";
import { SealedPdfLink } from "@/components/manifest/SealedPdfLink";
import { ManifestRequestForm, RequestActions } from "@/components/manifest/RequestForms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Manifest" };

export default async function ManifestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { incident } = sp;
  const v = await requireViewer(undefined, `/trips/${id}/manifest`);
  const paging = await pagingFor(v, sp);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, tenant: schema.tenants.name, driver: schema.users.displayName }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId)).where(eq(schema.trips.id, id));
  if (!row) notFound();
  const acc = await manifestContext(v, row.t);
  const ip = await clientIp();
  if (!acc.ok) {
    await audit(v.user.id, "manifest_denied", "trip", id, null, ip);
    return (
      <div className="min-h-screen"><StaffHeader v={v} dark={false} />
        <main className="mx-auto max-w-lg p-6"><div className="card p-6"><h1 className="text-lg font-semibold">Manifest locked</h1><p className="mt-2 text-sm text-snow/70">Access to {row.t.code} is limited to the operator, the driver, FRSC (after departure), or an approved request. This attempt was logged.</p>
          <ManifestRequestForm tripId={id} />
          <Link href="/control" className="btn btn-ink mt-4">Back</Link></div></main>
      </div>
    );
  }
  const cistechViewer = v.isSuperAdmin || v.memberships.some((m) => m.role === "central_operator");
  await audit(v.user.id, "manifest_view", "trip", id, `${incident ? `incident:${incident}` : acc.ctx.activeIncident ? "incident" : acc.ctx.isFrsc ? "frsc" : acc.ctx.requestApproved ? "request" : "auto"}${cistechViewer ? ` cistech_read=${acc.ctx.cistechRead}` : ""}`, ip);
  const pendingReqs = canApproveManifestRequest(v, row.t.tenantId) ? await db.select().from(schema.manifestRequests).where(and(eq(schema.manifestRequests.tripId, id), eq(schema.manifestRequests.status, "pending"))) : [];
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, id)).orderBy(asc(schema.passengers.seatNo));
  return (
    <div className="min-h-screen">
      <StaffHeader v={v} dark={false} />
      <main className="mx-auto max-w-5xl p-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-snow/60">{row.tenant} · {row.plate} · Driver {row.driver ?? "—"}</p>
            <h1 className="text-2xl font-semibold">Manifest {row.t.code}</h1>
            <p className="text-sm text-snow/70">{row.r.origin} → {row.r.destination} · <span className="capitalize">{row.t.status}</span> · {pax.length} passengers</p>
          </div>
          <div className="space-y-2 text-right">
            <p className="rounded-md bg-amber/15 px-3 py-2 text-xs font-medium text-snow">Viewing is audited. Do not share passenger data.<InfoTip text="Every manifest view is written to the audit log with who opened it and why. Passenger data must not be copied or shared." doc="manifests-privacy#audit" className="ml-1 align-middle" /></p>
            {(row.t.manifestClosedAt || row.t.manifestSha256) && (
              <div className="flex flex-col items-end gap-2">
                <SealedPdfLink tripId={id} closed />
                {row.t.manifestSha256 && <p className="text-xs text-snow/60">Sealed {row.t.manifestClosedAt?.toISOString().slice(0, 16).replace("T", " ")} UTC · SHA-256 {row.t.manifestSha256.slice(0, 16)}…</p>}
              </div>
            )}
          </div>
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-fg/[.03] text-left text-xs uppercase tracking-wider text-snow/50"><tr><th className="p-3">Seat</th><th className="p-3">Passenger</th><th className="p-3">Phone</th><th className="p-3">Next of kin</th><th className="p-3">NIN</th><th className="p-3">Verified</th><th className="p-3">Boarding</th></tr></thead>
            <tbody>
              {pendingReqs.length > 0 && <tr><td colSpan={7} className="p-3"><RequestActions requests={pendingReqs.map((r) => ({ id: r.id }))} /></td></tr>}
              {pageSlice(pax, paging).map((p) => {
                const lv = levelInfo(p.verificationLevel);
                const m = maskPassengerRow(p);
                return (
                  <tr key={p.id} className="border-t border-fg/5">
                    <td className="p-3 font-semibold tabular">{p.seatNo}</td>
                    <td className="p-3"><div className="font-semibold"><RevealField tripId={id} passengerId={p.id} field="name" masked={m.name} label="name" /></div><div className="text-xs text-snow/50">{p.ageBand ?? ""}{p.guardianSeat ? ` · with seat ${p.guardianSeat}` : ""}</div></td>
                    <td className="p-3 tabular">{p.phoneEnc ? <RevealField tripId={id} passengerId={p.id} field="phone" masked={m.phone} label="phone" /> : <span className="text-snow/40">no phone</span>}</td>
                    <td className="p-3"><div><RevealField tripId={id} passengerId={p.id} field="nokName" masked={m.nokName} label="next of kin name" /> <span className="text-xs text-snow/50">{p.nokRelationship}</span></div><div className="tabular text-snow/70"><RevealField tripId={id} passengerId={p.id} field="nokPhone" masked={m.nokPhone} label="next of kin phone" /></div></td>
                    <td className="p-3 tabular">{p.ninEnc ? <RevealField tripId={id} passengerId={p.id} field="nin" masked={m.nin} label="NIN" /> : <span className="text-snow/40">—</span>}</td>
                    <td className="p-3"><span className={`pill ${p.verificationLevel >= 2 ? "bg-safe/15 text-safe" : p.verificationLevel === 1 ? "bg-amber/20 text-snow" : "bg-fg/5 text-snow/60"}`}>{lv.code} {lv.label}</span><div className="mt-1 text-[11px] text-snow/55">{checksDone(p.checks ?? {}, !!p.ninEnc).join(" · ") || "no checks"}</div></td>
                    <td className="p-3 capitalize">{p.boardingStatus.replace("_", " ")}</td>
                  </tr>
                );
              })}
              {pax.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-snow/50">No passengers recorded.</td></tr>}
            </tbody>
          </table>
          <div className="p-3"><Pagination total={pax.length} page={paging.page} size={paging.size} /></div>
        </div>
      </main>
    </div>
  );
}
