"use client";
import { useActionState } from "react";
import { addRoute, addVehicle, addDriver, type S } from "./actions";

const Msg = ({ s }: { s: S }) => s.error ? <p className="text-sm font-medium text-alert">{s.error}</p> : s.ok ? <p className="text-sm font-medium text-safe">{s.ok}</p> : null;

export function RouteForm({ tenantId, towns }: { tenantId: string; towns: string[] }) {
  const [s, a, p] = useActionState<S, FormData>(addRoute, {});
  return (
    <form action={a} className="grid gap-2 sm:grid-cols-5">
      <input type="hidden" name="tenantId" value={tenantId} />
      <select name="from" className="field sm:col-span-2">{towns.map((t) => <option key={t}>{t}</option>)}</select>
      <select name="to" defaultValue={towns[1]} className="field sm:col-span-2">{towns.map((t) => <option key={t}>{t}</option>)}</select>
      <button className="btn btn-ink" disabled={p}>{p ? "Routing…" : "Add route"}</button>
      <div className="sm:col-span-5"><Msg s={s} /></div>
    </form>
  );
}

export function VehicleForm({ tenantId }: { tenantId: string }) {
  const [s, a, p] = useActionState<S, FormData>(addVehicle, {});
  return (
    <form action={a} className="grid gap-2 sm:grid-cols-6">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input name="plate" placeholder="Plate" required className="field sm:col-span-1" />
      <input name="model" placeholder="Model, e.g. Toyota Hiace" className="field sm:col-span-2" />
      <input name="seats" type="number" placeholder="Seats" required className="field" />
      <input name="imei" placeholder="Tracker IMEI (15 digits)" className="field sm:col-span-2" />
      <button className="btn btn-ink sm:col-span-1" disabled={p}>Add vehicle</button>
      <div className="sm:col-span-5"><Msg s={s} /></div>
    </form>
  );
}

export function DriverForm({ tenantId }: { tenantId: string }) {
  const [s, a, p] = useActionState<S, FormData>(addDriver, {});
  return (
    <form action={a} className="grid gap-2 sm:grid-cols-4">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input name="displayName" placeholder="Full name" required className="field" />
      <input name="username" placeholder="Username" required className="field" />
      <input name="phone" placeholder="Phone" required className="field" />
      <input name="password" type="password" placeholder="Password (10+)" required className="field" />
      <input name="cancelPin" inputMode="numeric" placeholder="Cancel PIN" required className="field" />
      <input name="duressPin" inputMode="numeric" placeholder="Duress PIN" required className="field" />
      <input name="licenseNo" placeholder="Licence no." className="field" />
      <button className="btn btn-ink" disabled={p}>Add driver</button>
      <div className="sm:col-span-4"><Msg s={s} /></div>
    </form>
  );
}
