import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { canExportManifestPdf, manifestRoleLabel } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { BackButton } from "@/components/ui/BackButton";
import { manifestContext } from "@/lib/manifestAccess";
import { manifestRowView } from "@/lib/manifestRows";
import { ManifestTable } from "@/components/manifest/ManifestTable";
import { NavIcon } from "@/components/nav/Icon";
import { ensureSealedPdf } from "@/lib/manifest";
import { ExportPdfForm } from "@/components/manifest/ExportPdfForm";
import { NoCopy } from "@/components/manifest/NoCopy";
import { InfoTip } from "@/components/ui/Tooltip";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = { title: "Sealed manifest" };

const when = (d: Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(d) + " WAT";

export default async function SealedManifestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await requireViewer(undefined, `/trips/${id}/manifest/sealed`);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ t: schema.trips, r: schema.routes, plate: schema.vehicles.plate, tenant: schema.tenants.name, driver: schema.users.displayName }).from(schema.trips)
    .innerJoin(schema.routes, eq(schema.routes.id, schema.trips.routeId)).innerJoin(schema.vehicles, eq(schema.vehicles.id, schema.trips.vehicleId))
    .innerJoin(schema.tenants, eq(schema.tenants.id, schema.trips.tenantId)).leftJoin(schema.users, eq(schema.users.id, schema.trips.driverUserId)).where(eq(schema.trips.id, id));
  if (!row) notFound();
  if (!row.t.manifestClosedAt && !row.t.manifestSha256) notFound();
  const acc = await manifestContext(v, row.t);
  const ip = await clientIp();
  if (!acc.ok) {
    await audit(v.user.id, "manifest_denied", "trip", id, "sealed", ip);
    notFound();
  }
  const sealed = await ensureSealedPdf(id);
  const hash = "hash" in sealed ? sealed.hash : row.t.manifestSha256;
  const intact = "intact" in sealed ? sealed.intact : null;
  const rebuilt = "rebuilt" in sealed && sealed.rebuilt;
  const viewedAt = new Date();
  const stamp = `${v.user.displayName} · ${manifestRoleLabel(v, acc.ctx.isFrsc)} · ${when(viewedAt)}`;
  await audit(v.user.id, "manifest_sealed_view", "trip", id, `sha256=${hash ?? ""} intact=${intact} rebuilt=${rebuilt}`, ip);
  const pax = await db.select().from(schema.passengers).where(eq(schema.passengers.tripId, id)).orderBy(asc(schema.passengers.seatNo));
  const canExport = canExportManifestPdf(v, acc.ctx.isFrsc);
  const marks = Array.from({ length: 18 }, () => stamp);
  return (
    <NoCopy className="sc-sealed min-h-screen">
      <div className="sc-sealed-mark" aria-hidden>
        {marks.map((m, i) => <span key={i}>{m}</span>)}
      </div>
      <StaffHeader v={v} dark={false} />
      <main data-sc-scroll="page" className="relative z-0 mx-auto max-w-5xl p-5">
        <div className="sc-sealed-noprint mb-4 flex flex-wrap items-center justify-between gap-3">
          <BackButton fallback={`/trips/${id}/manifest`} label="Manifest" />
        </div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-snow/60">{row.tenant} · {row.plate} · Driver {row.driver ?? "—"}</p>
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold"><NavIcon name="ClipboardList" size="lg" />Sealed manifest {row.t.code}</h1>
            <p className="text-sm text-snow/70">{row.r.origin} → {row.r.destination} · <span className="capitalize">{row.t.status}</span> · {pax.length} passengers</p>
          </div>
          <p className="rounded-md bg-amber/15 px-3 py-2 text-xs font-medium text-snow">
            Viewing is audited. Personal details stay hidden until you reveal a field.
            <InfoTip text="This is the sealed record, viewed in the platform. Do not share passenger data." doc="manifests-privacy#audit" className="ml-1 align-middle" />
          </p>
        </div>
        <section className="card mb-4 p-4 text-sm" data-testid="sealed-meta">
          <p>Closed {row.t.manifestClosedAt ? when(row.t.manifestClosedAt) : "—"}</p>
          <p className="mt-1 break-all text-xs text-snow/60">SHA-256 {hash ?? "—"}</p>
          <p className="mt-1 text-xs">
            {intact === true ? "The stored file matches this hash." : intact === false ? "The stored file is missing or no longer matches this hash. This view is built from the passenger record." : "Seal recorded."}
            {rebuilt ? " A missing file was rebuilt for this view; the original hash was kept." : ""}
          </p>
          <p className="mt-2 text-xs text-snow/55">Opened by {stamp}</p>
        </section>
        <ManifestTable tripId={id} rows={pax.map(manifestRowView)} />
        <div className="sc-sealed-noprint">{canExport && <ExportPdfForm tripId={id} />}</div>
      </main>
    </NoCopy>
  );
}
