"use client";
import { useActionState, useState, useTransition } from "react";
import { addPassenger, confirmNok, departTrip, arriveTrip, sendPassengerOtp, verifyPassengerOtp, setBoarding, smsTicketToNok, type FormState } from "../../actions";

export type PaxRow = { id: string; seatNo: number; name: string; phone: string | null; nokName: string; nokPhone: string; level: number; levelCode: string; levelLabel: string; boarding: string; ageBand: string | null; ticketUrl: string };

export function AddPassenger({ tripId, seats, taken }: { tripId: string; seats: number; taken: number[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addPassenger.bind(null, tripId), {});
  const [age, setAge] = useState("adult");
  const free = Array.from({ length: seats }, (_, i) => i + 1).filter((s) => !taken.includes(s));
  return (
    <form action={action} key={state.ok ?? "f"} className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-1"><label className="label">Seat</label><select name="seatNo" className="field">{free.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div className="sm:col-span-3"><label className="label">Passenger full name</label><input name="name" required className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Age</label><select name="ageBand" value={age} onChange={(e) => setAge(e.target.value)} className="field"><option value="adult">Adult</option><option value="child">Child</option><option value="elderly">Elderly</option></select></div>
      <div className="sm:col-span-2"><label className="label">Passenger phone <span className="normal-case text-ink/40">(optional)</span></label><input name="phone" inputMode="tel" placeholder="0803 000 0000" className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Next of kin name</label><input name="nokName" required className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Next of kin phone</label><input name="nokPhone" required inputMode="tel" placeholder="0805 000 0000" className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Relationship</label><input name="nokRelationship" placeholder="Sister, husband…" className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Fare paid (₦)</label><input name="fareNaira" className="field" placeholder="Uses the trip fare if blank" /></div>
      <div className="sm:col-span-2"><label className="label">Payment</label><select name="paymentMethod" className="field"><option value="">—</option><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="card">Card</option></select></div>
      <div className="sm:col-span-2"><label className="label">Receipt / ref</label><input name="paymentRef" className="field" /></div>
      {age === "child" && <div className="sm:col-span-2"><label className="label">Travelling with seat</label><input name="guardianSeat" type="number" min={1} max={seats} required className="field" /></div>}
      <label className="flex items-start gap-2 text-sm sm:col-span-6"><input type="checkbox" name="consent" required className="mt-1" /><span>I read the privacy notice to the passenger. Their details are used for safety on this trip, shared only in an emergency, and deleted after 90 days unless an incident needs them.</span></label>
      <div className="flex items-center gap-3 sm:col-span-6">
        <button className="btn btn-ink" disabled={pending}>{pending ? "Saving…" : "Add to manifest"}</button>
        {state.error && <span className="text-sm font-medium text-alert">{state.error}</span>}
        {state.ok && <span className="text-sm font-medium text-safe">{state.ok}</span>}
      </div>
    </form>
  );
}

export function PaxList({ rows, open }: { rows: PaxRow[]; open: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [otp, setOtp] = useState<Record<string, string>>({});
  const say = (id: string, r: FormState) => setMsg((m) => ({ ...m, [id]: r.error ?? `${r.ok ?? ""}${r.devCode ? ` Test code: ${r.devCode}` : ""}` }));
  return (
    <ul className="divide-y divide-black/5">
      {rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-3 p-4">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-ink text-sm font-semibold text-white tabular">{p.seatNo}</span>
          <div className="min-w-[180px] flex-1">
            <div className="font-semibold">{p.name} {p.ageBand && p.ageBand !== "adult" && <span className="pill bg-black/5 capitalize">{p.ageBand}</span>}</div>
            <div className="text-xs text-ink/60">{p.phone ?? "No phone"} · NOK {p.nokName} {p.nokPhone}</div>
            {msg[p.id] && <div className="mt-1 text-xs font-medium text-safe">{msg[p.id]}</div>}
          </div>
          <span className={`pill ${p.level >= 2 ? "bg-safe/15 text-safe" : p.level === 1 ? "bg-amber/20" : "bg-black/5 text-ink/60"}`} title={p.levelLabel}>{p.levelCode} {p.levelLabel}</span>
          {open && (
            <div className="flex flex-wrap items-center gap-1.5">
              {p.level < 1 && <button disabled={pending} onClick={() => start(() => confirmNok(p.id))} className="btn btn-ghost !border-black/15 !px-2 !py-1 text-xs" title="You called the next of kin and they confirmed">NOK confirmed</button>}
              {p.phone && p.level < 2 && (otp[p.id] === undefined
                ? <button disabled={pending} onClick={() => start(async () => { say(p.id, await sendPassengerOtp(p.id)); setOtp((o) => ({ ...o, [p.id]: "" })); })} className="btn btn-ghost !border-black/15 !px-2 !py-1 text-xs">Send OTP</button>
                : <span className="flex gap-1"><input value={otp[p.id]} onChange={(e) => setOtp((o) => ({ ...o, [p.id]: e.target.value }))} placeholder="Code" className="field !w-20 !py-1 text-xs" /><button disabled={pending} onClick={() => start(async () => say(p.id, await verifyPassengerOtp(p.id, otp[p.id])))} className="btn btn-safe !px-2 !py-1 text-xs">Verify</button></span>)}
              {!p.phone && <button disabled={pending} onClick={() => start(async () => say(p.id, await smsTicketToNok(p.id)))} className="btn btn-ghost !border-black/15 !px-2 !py-1 text-xs">SMS ticket to NOK</button>}
              <select value={p.boarding} onChange={(e) => start(() => setBoarding(p.id, e.target.value as "booked"))} className="field !w-auto !py-1 text-xs"><option value="booked">Booked</option><option value="boarded">Boarded</option><option value="no_show">No show</option></select>
            </div>
          )}
          <a href={p.ticketUrl} target="_blank" className="text-xs font-semibold text-safe underline">Ticket</a>
        </li>
      ))}
      {rows.length === 0 && <li className="p-6 text-center text-ink/50">No passengers yet.</li>}
    </ul>
  );
}

export function TripControls({ tripId, status }: { tripId: string; status: string }) {
  const [pending, start] = useTransition();
  const [r, setR] = useState<FormState>({});
  return (
    <div className="flex flex-wrap items-center gap-2">
      {["scheduled", "boarding"].includes(status) && <button disabled={pending} onClick={() => start(async () => setR(await departTrip(tripId)))} className="btn btn-safe">Depart now</button>}
      {status === "departed" && <button disabled={pending} onClick={() => start(() => arriveTrip(tripId))} className="btn btn-ink">Mark arrived</button>}
      {r.error && <span className="text-sm font-medium text-alert">{r.error}</span>}
      {r.ok && <span className="text-sm font-medium text-safe">{r.ok}</span>}
    </div>
  );
}
