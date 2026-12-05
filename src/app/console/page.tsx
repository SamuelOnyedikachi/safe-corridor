import { Pagination } from "@/components/ui/Pagination";
import { DrillNumber } from "@/components/ui/Drill";
import { drillHref } from "@/lib/drill";
import { pagingFor } from "@/lib/paging.server";
import { pageSlice } from "@/lib/paging";
import Link from "next/link";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireViewer } from "@/lib/guard";
import { tenantIdsWith } from "@/lib/permissions";
import { settingsOf } from "@/lib/rules";
import { getSettings } from "@/lib/settings";
import { TOWNS } from "@/lib/towns";
import { AdminPage, Panel, Badge, Field, Empty } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import * as A from "./actions";
import { aiOn } from "@/lib/ai/config";
import { AiSnap } from "@/components/ai/AiSnap";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fleet & routes" };
const ago = (d: Date | null) => !d ? "never" : `${Math.round((Date.now() - d.getTime()) / 60000)} min ago`;
const towns = TOWNS.map((x) => x.name).sort();

export default async function ConsolePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const v = await requireViewer((x) => x.isSuperAdmin || tenantIdsWith(x, ["owner_admin"]).length > 0, "/console");
  const owned = v.isSuperAdmin ? await db.select().from(schema.tenants).where(inArray(schema.tenants.type, ["company", "park", "fleet"])).orderBy(asc(schema.tenants.isDemo), asc(schema.tenants.name)) : await db.select().from(schema.tenants).where(inArray(schema.tenants.id, tenantIdsWith(v, ["owner_admin"])));
  const sp = await searchParams;
  const { t, show } = sp;
  const pgs = { routes: await pagingFor(v, sp, "routes"), vehicles: await pagingFor(v, sp, "vehicles"), drivers: await pagingFor(v, sp, "drivers"), parks: await pagingFor(v, sp, "parks") };
  const docAi = await aiOn("docExpiry");
  const all = show === "all";
  const tenant = owned.find((x) => x.id === t) ?? owned[0];
  if (!tenant) return <AdminPage v={v} active="/console" title="Fleet & routes"><Empty>No operator yet.</Empty></AdminPage>;
  const [vehicles, routes, drivers, parks, ps] = await Promise.all([
    db.select({ v: schema.vehicles, d: schema.devices }).from(schema.vehicles).leftJoin(schema.devices, eq(schema.devices.vehicleId, schema.vehicles.id)).where(eq(schema.vehicles.tenantId, tenant.id)).orderBy(desc(schema.vehicles.active), asc(schema.vehicles.plate)),
    db.select().from(schema.routes).where(eq(schema.routes.tenantId, tenant.id)).orderBy(desc(schema.routes.active), asc(schema.routes.name)),
    db.select({ u: schema.users, d: schema.drivers }).from(schema.drivers).innerJoin(schema.users, eq(schema.users.id, schema.drivers.userId)).where(eq(schema.drivers.tenantId, tenant.id)).orderBy(asc(schema.users.displayName)),
    db.select().from(schema.parks).where(eq(schema.parks.tenantId, tenant.id)).orderBy(desc(schema.parks.active), asc(schema.parks.name)),
    getSettings(),
  ]);
  const s = settingsOf(tenant.settings, ps.defaultAckSeconds);
  const keep = <T,>(xs: T[], on: (x: T) => boolean) => (all ? xs : xs.filter(on));
  const q = (extra: Record<string, string>) => `/console?${new URLSearchParams({ t: tenant.id, ...extra })}`;
  const retired = routes.filter((r) => !r.active).length + vehicles.filter((x) => !x.v.active).length + drivers.filter((x) => x.u.status !== "active").length + parks.filter((x) => !x.active).length;
  return (
    <AdminPage v={v} active="/console" title={tenant.name} wide
      actions={<div className="flex flex-wrap items-center gap-2">
        {owned.length > 1 && <form><select name="t" defaultValue={tenant.id} className="dark-field !w-56 !py-1">{owned.map((o) => <option key={o.id} value={o.id}>{o.name}{o.isDemo ? " (sample)" : ""}</option>)}</select><button className="btn btn-ghost btn-sm ml-2">Open</button></form>}
        <Link href={q(all ? {} : { show: "all" })} className="btn btn-ghost btn-sm">{all ? "Hide retired" : `Show retired (${retired})`}</Link>
        <Link href={`/admin/orgs/${tenant.id}`} className="btn btn-ghost btn-sm">Organisation & alarm rules</Link>
      </div>}>
      <section className="sc-panel grid grid-cols-2 gap-4 p-4 text-sm sm:grid-cols-5">
        {[["Acknowledge within", `${Math.round(s.ackSeconds / 6) / 10} min`], ["Long stop alarm", `${s.longStopMin} min`], ["Silence alarm", `${s.signalLossMin} min`], ["Off-route buffer", `${s.deviationM} m`], ["Min. verification", `L${s.minVerification}`]].map(([k, val]) => <div key={k}><p className="text-xs text-snow/50">{k}</p><p className="font-medium">{val}</p></div>)}
      </section>

      <Panel title="Routes" hint={<DrillNumber href={drillHref("routes", { operator: tenant.id })}>{routes.filter((r) => r.active).length}</DrillNumber>}>
        <ul className="mb-4 divide-y divide-fg/5 text-sm">
          {pageSlice(keep(routes, (r) => r.active), pgs.routes).map((r) => (
            <li key={r.id}><details className="sc-row"><summary className="flex flex-wrap items-center gap-2 py-2">
              <span className={`font-medium ${r.active ? "" : "text-snow/40 line-through"}`}>{r.name}</span>{!r.active && <Badge>retired</Badge>}
              <span className="ml-auto text-xs text-snow/50">{(r.path as unknown[]).length} pts · {Math.round(r.expectedMinutes / 6) / 10} h · buffer {r.bufferM} m · {r.source === "demo" ? "simulated" : r.source}</span></summary>
              <div className="flex flex-wrap items-end gap-2 pb-3">
                <ActionForm action={A.updateRoute.bind(null, r.id)} className="flex flex-wrap items-end gap-2">
                  <Field label="Name"><input name="name" defaultValue={r.name} className="dark-field" /></Field>
                  <Field label="Expected minutes"><input name="expectedMinutes" type="number" defaultValue={r.expectedMinutes} className="dark-field !w-28" /></Field>
                  <Field label="Buffer (m)"><input name="bufferM" type="number" defaultValue={r.bufferM} className="dark-field !w-28" /></Field>
                  <Field label="Fare (₦)"><input name="fareNaira" defaultValue={r.fareKobo != null ? String(r.fareKobo / 100) : ""} className="dark-field !w-28" /></Field>
                  <button className="btn btn-ghost btn-sm">Save</button>
                </ActionForm>
                <ActionForm action={A.setRouteActive.bind(null, r.id, !r.active)} confirm={r.active ? `Retire ${r.name}?` : undefined}><button className={`btn btn-sm ${r.active ? "btn-ghost" : "btn-mint"}`}>{r.active ? "Retire" : "Restore"}</button></ActionForm>
              </div></details></li>
          ))}
          {routes.length === 0 && <li className="py-3 text-snow/45">No routes yet.</li>}
        </ul>
        <Pagination name="routes" total={keep(routes, (r) => r.active).length} page={pgs.routes.page} size={pgs.routes.size} className="mb-4" />
        <ActionForm action={A.addRoute} className="grid gap-2 sm:grid-cols-6">
          <input type="hidden" name="tenantId" value={tenant.id} />
          <Field label="From" className="sm:col-span-2"><select name="from" className="dark-field">{towns.map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="To" className="sm:col-span-2"><select name="to" defaultValue={towns[1]} className="dark-field">{towns.map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Buffer (m)"><input name="bufferM" type="number" placeholder="1000" className="dark-field" /></Field>
          <div className="flex items-end"><button className="btn btn-mint btn-sm w-full">Add route</button></div>
        </ActionForm>
      </Panel>

      <Panel title="Vehicles and trackers" hint={<DrillNumber href={drillHref("vehicles", { operator: tenant.id })}>{vehicles.filter((x) => x.v.active).length}</DrillNumber>}>
        <ul className="mb-4 divide-y divide-fg/5 text-sm">
          {pageSlice(keep(vehicles, (x) => x.v.active), pgs.vehicles).map(({ v: veh, d }) => (
            <li key={veh.id}><details className="sc-row"><summary className="flex flex-wrap items-center gap-2 py-2">
              <span className={`font-medium ${veh.active ? "" : "text-snow/40 line-through"}`}>{veh.plate}</span><span className="text-snow/55">{veh.model} · {veh.seats} seats</span>{!veh.active && <Badge>retired</Badge>}
              <span className="ml-auto text-xs text-snow/50">{d ? `${d.model} …${d.identifier.slice(-4)} · seen ${ago(d.lastSeenAt)}` : "Driver phone only"}</span></summary>
              <div className="flex flex-wrap items-end gap-2 pb-3">
                <ActionForm action={A.updateVehicle.bind(null, veh.id)} className="flex flex-wrap items-end gap-2">
                  <Field label="Plate"><input name="plate" defaultValue={veh.plate} className="dark-field !w-32" /></Field>
                  <Field label="Model"><input name="model" defaultValue={veh.model ?? ""} className="dark-field !w-40" /></Field>
                  <Field label="Type"><select name="kind" defaultValue={veh.kind} className="dark-field !w-28">{["bus", "minibus", "coach", "car"].map((k) => <option key={k}>{k}</option>)}</select></Field>
                  <Field label="Seats"><input name="seats" type="number" defaultValue={veh.seats} className="dark-field !w-20" /></Field>
                  <Field label="Tracker IMEI"><input name="imei" defaultValue={d?.identifier ?? ""} className="dark-field !w-44" /></Field>
                  <Field label="Colour"><input name="color" defaultValue={veh.color ?? ""} className="dark-field !w-24" /></Field>
                  <Field label="Year"><input name="year" type="number" defaultValue={veh.year ?? ""} className="dark-field !w-20" /></Field>
                  <Field label="Chassis"><input name="chassis" defaultValue={veh.chassis ?? ""} className="dark-field !w-40" /></Field>
                  <Field label="Insurance expires"><input name="insuranceExpires" type="date" defaultValue={veh.insuranceExpires ?? ""} className="dark-field" /></Field>
                  <Field label="Roadworthiness expires"><input name="roadworthinessExpires" type="date" defaultValue={veh.roadworthinessExpires ?? ""} className="dark-field" /></Field>
                  <Field label="Status"><select name="fleetStatus" defaultValue={veh.fleetStatus ?? "active"} className="dark-field">{["active","maintenance","decommissioned"].map((s) => <option key={s}>{s}</option>)}</select></Field>
                  {d && <label className="flex items-center gap-1 pb-2 text-xs text-snow/60"><input type="checkbox" name="removeTracker" /> remove tracker if blank</label>}
                  {docAi && <AiSnap kind="doc" dark extra={{ plate: veh.plate }} className="w-full" />}
                  <button className="btn btn-ghost btn-sm">Save</button>
                </ActionForm>
                <ActionForm action={A.setVehicleActive.bind(null, veh.id, !veh.active)} confirm={veh.active ? `Retire ${veh.plate}?` : undefined}><button className={`btn btn-sm ${veh.active ? "btn-ghost" : "btn-mint"}`}>{veh.active ? "Retire" : "Restore"}</button></ActionForm>
              </div></details></li>
          ))}
          {vehicles.length === 0 && <li className="py-3 text-snow/45">No vehicles yet.</li>}
        </ul>
        <Pagination name="vehicles" total={keep(vehicles, (x) => x.v.active).length} page={pgs.vehicles.page} size={pgs.vehicles.size} className="mb-4" />
        <ActionForm action={A.addVehicle} resetOnOk className="grid gap-2 sm:grid-cols-7">
          <input type="hidden" name="tenantId" value={tenant.id} />
          {docAi && <AiSnap kind="doc" dark className="sm:col-span-7" />}
          <input name="plate" placeholder="Plate" required className="dark-field" />
          <input name="model" placeholder="Model, e.g. Toyota Hiace" className="dark-field sm:col-span-2" />
          <select name="kind" className="dark-field" defaultValue="minibus">{["bus", "minibus", "coach", "car"].map((k) => <option key={k}>{k}</option>)}</select>
          <input name="seats" type="number" placeholder="Seats" required className="dark-field" />
          <input name="imei" placeholder="Tracker IMEI (15 digits)" className="dark-field" />
          <input name="color" placeholder="Colour" className="dark-field" />
          <input name="year" type="number" placeholder="Year" className="dark-field" />
          <input name="insuranceExpires" type="date" className="dark-field" title="Insurance expiry" />
          <input name="roadworthinessExpires" type="date" className="dark-field" title="Roadworthiness expiry" />
          <button className="btn btn-mint btn-sm">Add vehicle</button>
        </ActionForm>
      </Panel>

      <Panel title="Drivers" hint={<DrillNumber href={drillHref("drivers", { operator: tenant.id })}>{drivers.filter((x) => x.u.status === "active").length}</DrillNumber>} info={{ text: "The cancel PIN cancels a panic. The duress PIN looks like a cancel but silently raises an alarm. Share PINs in person only.", doc: "fleet-drivers#pins" }}>
        <ul className="mb-4 divide-y divide-fg/5 text-sm">
          {pageSlice(keep(drivers, (x) => x.u.status === "active"), pgs.drivers).map(({ u, d }) => (
            <li key={u.id}><details className="sc-row"><summary className="flex flex-wrap items-center gap-2 py-2">
              <span className={`font-medium ${u.status === "active" ? "" : "text-snow/40 line-through"}`}>{u.displayName}</span><span className="text-snow/45">@{u.username}</span>
              {u.status !== "active" && <Badge>{u.status}</Badge>}{u.mustChangePassword && <Badge tone="warn">temp password</Badge>}
              <span className="ml-auto text-xs text-snow/50">{u.phone ?? ""}{d.licenseNo ? ` · licence ${d.licenseNo}` : ""}</span></summary>
              <div className="grid gap-3 pb-3 lg:grid-cols-3">
                <ActionForm action={A.updateDriver.bind(null, u.id)} className="grid gap-2 rounded-lg bg-fg/5 p-3">
                  <input name="displayName" defaultValue={u.displayName} className="dark-field" />
                  <input name="phone" defaultValue={u.phone ?? ""} placeholder="Phone" className="dark-field" />
                  <input name="licenseNo" defaultValue={d.licenseNo ?? ""} placeholder="Licence no." className="dark-field" />
                  <input name="licenseExpires" type="date" defaultValue={d.licenseExpires ?? ""} className="dark-field" />
                  <input name="bloodGroup" defaultValue={d.bloodGroup ?? ""} placeholder="Blood group" className="dark-field" />
                  <input name="nin" placeholder="NIN (11 digits, leave blank to keep)" className="dark-field" />
                  <input name="nokName" placeholder="Next of kin name" className="dark-field" />
                  <input name="nokPhone" placeholder="Next of kin phone" className="dark-field" />
                  <button className="btn btn-ghost btn-sm justify-self-start">Save</button>
                </ActionForm>
                <ActionForm action={A.resetDriverPins.bind(null, u.id)} resetOnOk className="grid content-start gap-2 rounded-lg bg-fg/5 p-3">
                  <p className="text-xs text-snow/55">Reset PINs</p>
                  <input name="cancelPin" inputMode="numeric" placeholder="New cancel PIN" className="dark-field" />
                  <input name="duressPin" inputMode="numeric" placeholder="New duress PIN" className="dark-field" />
                  <button className="btn btn-ghost btn-sm justify-self-start">Reset PINs</button>
                </ActionForm>
                <div className="grid content-start gap-2 rounded-lg bg-fg/5 p-3">
                  <ActionForm action={A.resetDriverPassword.bind(null, u.id)} confirm={`Issue a new temporary password for @${u.username}?`}><button className="btn btn-ghost btn-sm">Reset password</button></ActionForm>
                  <ActionForm action={A.setDriverActive.bind(null, u.id, u.status !== "active")} confirm={u.status === "active" ? `Retire ${u.displayName}? They are signed out.` : undefined}><button className={`btn btn-sm ${u.status === "active" ? "btn-ghost" : "btn-mint"}`}>{u.status === "active" ? "Retire driver" : "Restore driver"}</button></ActionForm>
                </div>
              </div></details></li>
          ))}
          {drivers.length === 0 && <li className="py-3 text-snow/45">No drivers yet.</li>}
        </ul>
        <Pagination name="drivers" total={keep(drivers, (x) => x.u.status === "active").length} page={pgs.drivers.page} size={pgs.drivers.size} className="mb-4" />
        <ActionForm action={A.addDriver} resetOnOk className="grid gap-2 sm:grid-cols-4">
          <input type="hidden" name="tenantId" value={tenant.id} />
          <input name="displayName" placeholder="Full name" required className="dark-field" />
          <input name="username" placeholder="Username" required className="dark-field" />
          <input name="phone" placeholder="Phone" required className="dark-field" />
          <input name="licenseNo" placeholder="Licence no." className="dark-field" />
          <input name="licenseExpires" type="date" className="dark-field" title="Licence expiry" />
          <input name="bloodGroup" placeholder="Blood group" className="dark-field" />
          <input name="cancelPin" inputMode="numeric" placeholder="Cancel PIN" required className="dark-field" />
          <input name="duressPin" inputMode="numeric" placeholder="Duress PIN" required className="dark-field" />
          <button className="btn btn-mint btn-sm sm:col-span-2">Add driver (temporary password)</button>
        </ActionForm>
      </Panel>

      <Panel title="Parks" hint={<DrillNumber href={drillHref("parks", { operator: tenant.id })}>{parks.filter((x) => x.active).length}</DrillNumber>}>
        <ul className="mb-4 divide-y divide-fg/5 text-sm">
          {pageSlice(keep(parks, (x) => x.active), pgs.parks).map((pk) => (
            <li key={pk.id}><details className="sc-row"><summary className="flex flex-wrap items-center gap-2 py-2">
              <span className={`font-medium ${pk.active ? "" : "text-snow/40 line-through"}`}>{pk.name}</span>{!pk.active && <Badge>closed</Badge>}
              <span className="ml-auto text-xs text-snow/50">{pk.lat.toFixed(4)}, {pk.lon.toFixed(4)} · {pk.radiusM} m</span></summary>
              <div className="flex flex-wrap items-end gap-2 pb-3">
                <ActionForm action={A.updatePark.bind(null, pk.id)} className="flex flex-wrap items-end gap-2">
                  <Field label="Name"><input name="name" defaultValue={pk.name} className="dark-field !w-56" /></Field>
                  <Field label="Latitude"><input name="lat" defaultValue={pk.lat} className="dark-field !w-28" /></Field>
                  <Field label="Longitude"><input name="lon" defaultValue={pk.lon} className="dark-field !w-28" /></Field>
                  <Field label="Radius (m)"><input name="radiusM" type="number" defaultValue={pk.radiusM} className="dark-field !w-24" /></Field>
                  <button className="btn btn-ghost btn-sm">Save</button>
                </ActionForm>
                <ActionForm action={A.setParkActive.bind(null, pk.id, !pk.active)}><button className={`btn btn-sm ${pk.active ? "btn-ghost" : "btn-mint"}`}>{pk.active ? "Close park" : "Reopen"}</button></ActionForm>
              </div></details></li>
          ))}
          {parks.length === 0 && <li className="py-3 text-snow/45">No parks yet.</li>}
        </ul>
        <Pagination name="parks" total={keep(parks, (x) => x.active).length} page={pgs.parks.page} size={pgs.parks.size} className="mb-4" />
        <ActionForm action={A.addPark} resetOnOk className="grid gap-2 sm:grid-cols-6">
          <input type="hidden" name="tenantId" value={tenant.id} />
          <input name="name" placeholder="Park name, e.g. Jibowu terminal" required className="dark-field sm:col-span-2" />
          <input name="lat" placeholder="Latitude, e.g. 6.5244" required className="dark-field" />
          <input name="lon" placeholder="Longitude, e.g. 3.3792" required className="dark-field" />
          <input name="radiusM" type="number" defaultValue={300} className="dark-field" />
          <button className="btn btn-mint btn-sm">Add park</button>
        </ActionForm>
      </Panel>
    </AdminPage>
  );
}
