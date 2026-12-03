"use client";
import { useActionState } from "react";
import { sendControlMessage } from "@/app/control/actions";

type Driver = { id: string; name: string };
export function MessageCompose({ tenantId, tripId, routeId, drivers, defaultScope = "driver" }: {
  tenantId: string; tripId?: string | null; routeId?: string | null; drivers: Driver[]; defaultScope?: "driver" | "route" | "operator";
}) {
  const [state, action, pending] = useActionState(sendControlMessage, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="tenantId" value={tenantId} />
      {tripId && <input type="hidden" name="tripId" value={tripId} />}
      {routeId && <input type="hidden" name="routeId" value={routeId} />}
      <label className="block text-xs text-snow/60"><span className="mb-1 block">Send to</span>
        <select name="scope" defaultValue={defaultScope} className="dark-field">
          <option value="driver">One driver</option>
          <option value="route">Drivers on this route</option>
          <option value="operator">All of this operator's drivers</option>
        </select>
      </label>
      <label className="block text-xs text-snow/60"><span className="mb-1 block">Driver (for “one driver”)</span>
        <select name="toDriverId" className="dark-field">
          <option value="">—</option>
          {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <label className="block text-xs text-snow/60"><span className="mb-1 block">Message</span>
        <textarea name="body" required rows={3} className="dark-field" placeholder="Message to the driver…" />
      </label>
      <label className="flex items-center gap-2 text-xs text-snow/70">
        <input type="checkbox" name="sms" className="accent-[#3DDC97]" /> Also send as SMS
      </label>
      <button className="btn btn-mint btn-sm" disabled={pending}>{pending ? "Sending…" : "Send"}</button>
      {state.error && <p className="text-sm text-alert">{state.error}</p>}
      {state.ok && <p className="text-sm text-mint">{state.ok}</p>}
    </form>
  );
}
