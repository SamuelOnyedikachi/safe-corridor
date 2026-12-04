"use client";
import { useActionState, useState } from "react";
import { createTrip, type FormState } from "./actions";

type Opt = { id: string; name: string; tenantId: string | null };
export function NewTripForm({ tenants, routes, vehicles, drivers, parks, defaultAt }: { tenants: { id: string; name: string }[]; routes: Opt[]; vehicles: Opt[]; drivers: Opt[]; parks: Opt[]; defaultAt: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createTrip, {});
  const [tenantId, setTenant] = useState(tenants[0]?.id ?? "");
  const f = (xs: Opt[]) => xs.filter((x) => !x.tenantId || x.tenantId === tenantId);
  return (
    <form id="new-departure" data-k="New departure" action={action} className="grid gap-3 sm:grid-cols-2">
      <div className={tenants.length > 1 ? "" : "hidden"}><label className="label">Operator</label><select name="tenantId" value={tenantId} onChange={(e) => setTenant(e.target.value)} className="field">{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
      <div><label className="label">Route</label><select name="routeId" required className="field">{f(routes).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label">Vehicle</label><select name="vehicleId" required className="field">{f(vehicles).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label">Driver</label><select name="driverUserId" className="field"><option value="">— not assigned —</option>{f(drivers).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label">Boarding park</label><select name="parkId" className="field"><option value="">—</option>{f(parks).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label">Destination park</label><select name="destParkId" className="field"><option value="">From the route</option>{f(parks).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div><label className="label">Departure (Lagos time)</label><input type="datetime-local" name="scheduledAt" defaultValue={defaultAt} required className="field" /></div>
      <div><label className="label">Fare override (₦, optional)</label><input name="fareNaira" className="field" placeholder="Leave blank to use the route fare" /></div>
      <div className="flex items-end"><button className="btn btn-safe w-full" disabled={pending}>{pending ? "Creating…" : "Open boarding"}</button></div>
      {state.error && <p className="text-sm font-medium text-alert sm:col-span-2">{state.error}</p>}
    </form>
  );
}
