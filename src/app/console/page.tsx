import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";
import { settingsOf } from "@/lib/rules";
import { TOWNS } from "@/lib/towns";
import { StaffHeader } from "@/components/StaffHeader";
import { RouteForm, VehicleForm, DriverForm } from "./Forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fleet & routes" };
const ago = (d: Date | null) => !d ? "never" : `${Math.round((Date.now() - d.getTime()) / 60000)} min ago`;

export default async function ConsolePage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || tenantIdsWith(x, ["owner_admin"]).length > 0, "/console");
  const owned = v.isSuperAdmin ? await db.select().from(schema.tenants).where(inArray(schema.tenants.type, ["company", "park", "fleet"])) : await db.select().from(schema.tenants).where(inArray(schema.tenants.id, tenantIdsWith(v, ["owner_admin"])));
  const { t } = await searchParams;
  const tenant = owned.find((x) => x.id === t) ?? owned[0];
  if (!tenant) return <div><StaffHeader v={v} dark={false} /><p className="p-6">No operator.</p></div>;
  const [vehicles, routes, drivers] = await Promise.all([
    db.select({ v: schema.vehicles, d: schema.devices }).from(schema.vehicles).leftJoin(schema.devices, eq(schema.devices.vehicleId, schema.vehicles.id)).where(eq(schema.vehicles.tenantId, tenant.id)),
    db.select().from(schema.routes).where(eq(schema.routes.tenantId, tenant.id)),
    db.select({ u: schema.users }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.tenantId, tenant.id)),
  ]);
  const s = settingsOf(tenant.settings);
  return (
    <div className="min-h-screen">
      <StaffHeader v={v} active="/console" dark={false} />
      <main className="mx-auto max-w-5xl space-y-5 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-2xl font-semibold">{tenant.name}</h1>
          {owned.length > 1 && owned.map((o) => <a key={o.id} href={`/console?t=${o.id}`} className={`pill ${o.id === tenant.id ? "bg-ink text-white" : "bg-black/5"}`}>{o.name}</a>)}
        </div>
        <section className="card grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-5">
          {[["Acknowledge within", `${s.ackSeconds / 60} min`], ["Long stop alarm", `${s.longStopMin} min`], ["Silence alarm", `${s.signalLossMin} min`], ["Off-route buffer", `${s.deviationM} m`], ["Min. verification", `L${s.minVerification}`]].map(([k, val]) => <div key={k}><p className="label">{k}</p><p className="font-semibold">{val}</p></div>)}
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Routes <span className="text-sm font-normal text-ink/50">road geometry from our company map</span></h2>
          <ul className="mb-4 divide-y divide-black/5 text-sm">{routes.map((r) => <li key={r.id} className="flex justify-between py-2"><span className="font-medium">{r.name}</span><span className="text-ink/60">{(r.path as unknown[]).length} pts · {Math.round(r.expectedMinutes / 60 * 10) / 10} h · buffer {r.bufferM} m · {r.source}</span></li>)}</ul>
          <RouteForm tenantId={tenant.id} towns={TOWNS.map((x) => x.name).sort()} />
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Vehicles and trackers</h2>
          <ul className="mb-4 divide-y divide-black/5 text-sm">{vehicles.map(({ v: veh, d }) => <li key={veh.id} className="flex justify-between py-2"><span><b>{veh.plate}</b> <span className="text-ink/60">{veh.model} · {veh.seats} seats</span></span><span className="text-ink/60">{d ? `${d.model} …${d.identifier.slice(-4)} · seen ${ago(d.lastSeenAt)}` : "Driver phone only"}</span></li>)}</ul>
          <VehicleForm tenantId={tenant.id} />
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Drivers</h2>
          <ul className="mb-4 divide-y divide-black/5 text-sm">{drivers.map(({ u }) => <li key={u.id} className="flex justify-between py-2"><b>{u.displayName}</b><span className="text-ink/60">@{u.username}</span></li>)}</ul>
          <DriverForm tenantId={tenant.id} />
        </section>
      </main>
    </div>
  );
}
