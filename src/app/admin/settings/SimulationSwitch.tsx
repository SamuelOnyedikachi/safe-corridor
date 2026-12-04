"use client";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/components/admin/ActionForm";

type Status = { on: boolean; operators: number; vehicles: number; tripsOnRoad: number };
type Action = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

/** Explicit On / Off switch with a status line and a confirmation step (the change adds or removes vehicles on the live map). */
export function SimulationSwitch({ status, action }: { status: Status; action: Action }) {
  const [res, run, pending] = useActionState<ActionResult, FormData>(action, {});
  const [want, setWant] = useState<"on" | "off" | null>(null);
  const router = useRouter();
  useEffect(() => { if (res.ok) { setWant(null); router.refresh(); } }, [res, router]);
  const cur = status.on ? "on" : "off";
  const opt = (id: "on" | "off", label: string) => (
    <button type="button" role="radio" aria-checked={cur === id} data-testid={`simulation-${id}`} disabled={pending}
      onClick={() => setWant(id === cur ? null : id)}
      className={`min-w-20 rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${cur === id ? (id === "on" ? "bg-mint/20 text-mint ring-1 ring-mint/40" : "bg-fg/15 text-snow ring-1 ring-fg/25") : want === id ? "bg-fg/10 text-snow ring-1 ring-fg/30" : "text-snow/60 hover:bg-fg/5 hover:text-snow"}`}>
      {label}
    </button>
  );
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Simulation" className="inline-flex gap-1 rounded-xl bg-fg/5 p-1 ring-1 ring-line">{opt("on", "On")}{opt("off", "Off")}</div>
        <p data-testid="simulation-status" role="status" className="text-sm text-snow/75">
          {status.on
            ? <>Currently <b className="text-mint">On</b>: {status.operators} simulated operators, {status.vehicles} vehicles, {status.tripsOnRoad} trips on the road. They show on the live map and in the control room.</>
            : <>Currently <b>Off</b>: no simulated operators, vehicles or trips. The map shows real activity only.</>}
        </p>
      </div>
      {want && (
        <form action={run} data-testid="simulation-confirm" className="sc-fade rounded-xl bg-amber/10 p-3 text-sm ring-1 ring-amber/30">
          <input type="hidden" name="state" value={want} /><input type="hidden" name="confirm" value="yes" />
          <p className="font-medium">{want === "on" ? "Turn the simulation On?" : "Turn the simulation Off?"}</p>
          <p className="mt-1 text-xs text-snow/65">
            {want === "on"
              ? "This adds simulated operators, vehicles and moving trips to the live map and the control room for everyone who can see them. Real data is not changed."
              : "This removes the simulated operators, vehicles, trips and sample risk zones from the live map and the control room. Real operators, trips and incidents are never touched. The sample accounts stay."}
          </p>
          <div className="mt-2 flex gap-2">
            <button disabled={pending} className="btn btn-mint btn-sm" data-testid="simulation-confirm-yes">{pending ? "Working…" : want === "on" ? "Yes, turn On" : "Yes, turn Off"}</button>
            <button type="button" disabled={pending} onClick={() => setWant(null)} className="btn btn-ghost btn-sm">Cancel</button>
          </div>
        </form>
      )}
      {res.error && <p role="alert" className="text-sm text-[#FF8A8E]">{res.error}</p>}
      {res.ok && !want && <p role="status" className="text-sm text-mint">{res.ok}</p>}
    </div>
  );
}
