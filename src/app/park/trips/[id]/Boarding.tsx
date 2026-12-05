"use client";
import { InfoTip } from "@/components/ui/Tooltip";
import { useActionState, useState, useTransition } from "react";
import { AiSnap } from "@/components/ai/AiSnap";
import { RevealField } from "@/components/manifest/RevealField";
import { addPassenger, confirmNok, departTrip, arriveTrip, sendPassengerOtp, verifyPassengerOtp, setBoarding, smsTicketToNok, verifyPassengerNin, markPhotoId, type FormState } from "../../actions";

export type StepModes = { nokCall: string; phoneOtp: string; nin: string; ninCapture: string; photoId: string; phonePresent: string; minLevel: number };
const ID_TYPES: [string, string][] = [["voter_card", "Voter card"], ["drivers_licence", "Driver licence"], ["passport", "International passport"], ["nin_slip", "NIN slip / card"], ["other", "Other photo ID"]];
const req = (m: string) => (m === "required" ? <span className="normal-case text-alert">(required)</span> : <span className="normal-case text-snow/40">(optional)</span>);

export type PaxRow = { id: string; seatNo: number; name: string; phone: string | null; nokName: string; nokPhone: string; level: number; levelCode: string; levelLabel: string; boarding: string; ageBand: string | null; ticketUrl: string; ninMasked: string | null; checks: string[]; hasPhotoId: boolean; ninStatus: string | null };

export function AddPassenger({ tripId, seats, taken, modes, ai }: { tripId: string; seats: number; taken: number[]; modes: StepModes; ai?: { ticket: boolean; id: boolean } }) {
  const [idSeen, setIdSeen] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(addPassenger.bind(null, tripId), {});
  const [age, setAge] = useState("adult");
  // The form remounts after each successful add (key below); reset the client-side bits too, so a ticked "photo ID seen"
  // with a now-empty required ID type does not block the next passenger.
  const [lastOk, setLastOk] = useState(state.ok);
  if (state.ok !== lastOk) { setLastOk(state.ok); setIdSeen(false); setAge("adult"); }
  const free = Array.from({ length: seats }, (_, i) => i + 1).filter((s) => !taken.includes(s));
  return (
    <form action={action} key={state.ok ?? "f"} className="grid gap-3 sm:grid-cols-6">
      {(ai?.id || ai?.ticket) && (
        <div className="grid gap-2 sm:col-span-6 sm:grid-cols-2">
          {ai.id && <AiSnap kind="id" />}
          {ai.ticket && <AiSnap kind="ticket" extra={{ target: "boarding" }} />}
        </div>
      )}
      <div className="sm:col-span-1"><label className="label">Seat</label><select name="seatNo" className="field">{free.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div className="sm:col-span-3"><label className="label">Passenger full name</label><input name="name" required className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Age</label><select name="ageBand" value={age} onChange={(e) => setAge(e.target.value)} className="field"><option value="adult">Adult</option><option value="child">Child</option><option value="elderly">Elderly</option></select></div>
      <div className="sm:col-span-2"><label className="label">Passenger phone {req(modes.phonePresent)}</label><input name="phone" inputMode="tel" placeholder="0803 000 0000" required={modes.phonePresent === "required"} className="field" /></div>
      {modes.ninCapture !== "off" && <div className="sm:col-span-2"><label className="label flex items-center gap-1">NIN {req(modes.ninCapture)}<InfoTip text="Stored encrypted and shown masked. A missing NIN never blocks boarding unless your platform requires it." doc="verification#nin" /></label><input name="nin" inputMode="numeric" maxLength={11} pattern="[0-9]{11}" placeholder="11 digits" required={modes.ninCapture === "required"} className="field" autoComplete="off" /></div>}
      <div className="sm:col-span-2"><label className="label">Next of kin name</label><input name="nokName" required className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Next of kin phone</label><input name="nokPhone" required inputMode="tel" placeholder="0805 000 0000" className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Relationship</label><input name="nokRelationship" placeholder="Sister, husband…" className="field" /></div>
      <div className="sm:col-span-2"><label className="label">Fare paid (₦)</label><input name="fareNaira" className="field" placeholder="Trip fare" /></div>
      <div className="sm:col-span-2"><label className="label">Payment</label><select name="paymentMethod" className="field"><option value="">—</option><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="card">Card</option></select></div>
      <div className="sm:col-span-2"><label className="label">Receipt / ref</label><input name="paymentRef" className="field" /></div>
      {age === "child" && <div className="sm:col-span-2"><label className="label">Travelling with seat</label><input name="guardianSeat" type="number" min={1} max={seats} required className="field" /></div>}
      {modes.photoId !== "off" && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-fg/[.03] p-3 text-sm sm:col-span-6">
          <label className="flex items-center gap-2"><input type="checkbox" name="photoIdSeen" checked={idSeen} onChange={(e) => setIdSeen(e.target.checked)} required={modes.photoId === "required"} /> I saw the passenger&apos;s photo ID {req(modes.photoId)}</label>
          {idSeen && <select name="photoIdType" required className="field !w-auto !py-1">{<option value="">ID type…</option>}{ID_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        </div>
      )}
      <label className="flex items-start gap-2 text-sm sm:col-span-6"><input type="checkbox" name="consent" required className="mt-1" />
        <span>
          I read the privacy notice to the passenger. Their details are used for safety on this trip, shared only in an emergency, and deleted after 90 days unless an incident needs them.
        </span></label>
      <div className="flex items-center gap-3 sm:col-span-6">
        <button className="btn btn-ink" disabled={pending}>{pending ? "Saving…" : "Add to manifest"}</button>
        {state.error && <span className="text-sm font-medium text-alert">{state.error}</span>}
        {state.ok && <span className="text-sm font-medium text-safe">{state.ok}</span>}
      </div>
    </form>
  );
}

export function PaxList({ tripId, rows, open, modes }: { tripId: string; rows: PaxRow[]; open: boolean; modes: StepModes }) {
  const [idType, setIdType] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [otp, setOtp] = useState<Record<string, string>>({});
  const say = (id: string, r: FormState) => setMsg((m) => ({ ...m, [id]: r.error ?? `${r.ok ?? ""}${r.devCode ? ` Test code: ${r.devCode}` : ""}` }));
  return (
    <ul className="divide-y divide-fg/5">
      {rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-3 p-4">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-fg/15 text-sm font-semibold text-snow ring-1 ring-fg/30 tabular">{p.seatNo}</span>
          <div className="min-w-[180px] flex-1">
            <div className="font-semibold"><RevealField tripId={tripId} passengerId={p.id} field="name" masked={p.name} label="name" /> {p.ageBand && p.ageBand !== "adult" && <span className="pill bg-fg/5 capitalize">{p.ageBand}</span>}</div>
            <div className="mt-0.5 space-y-0.5 text-xs text-snow/70">
              <div>{p.phone ? <RevealField tripId={tripId} passengerId={p.id} field="phone" masked={p.phone} label="phone" /> : "No phone"}</div>
              <div>NOK <RevealField tripId={tripId} passengerId={p.id} field="nokName" masked={p.nokName} label="next of kin name" /> <RevealField tripId={tripId} passengerId={p.id} field="nokPhone" masked={p.nokPhone} label="next of kin phone" /></div>
              {p.ninMasked && <div>NIN <RevealField tripId={tripId} passengerId={p.id} field="nin" masked={p.ninMasked} label="NIN" /></div>}
            </div>
            <div className="mt-1 flex flex-wrap gap-1" data-testid="checks">{p.checks.length ? p.checks.map((c) => <span key={c} className="pill bg-safe/10 text-[11px] text-safe">✓ {c}</span>) : <span className="text-[11px] text-snow/40">No checks done</span>}</div>
            {msg[p.id] && <div className="mt-1 text-xs font-medium text-safe">{msg[p.id]}</div>}
          </div>
          <span className={`pill ${p.level >= 2 ? "bg-safe/15 text-safe" : p.level === 1 ? "bg-amber/20" : "bg-fg/5 text-snow/60"}`} title={p.levelLabel}>{p.levelCode} {p.levelLabel}</span>
          {open && (
            <div className="flex flex-wrap items-center gap-1.5">
              {modes.nokCall !== "off" && p.level < 1 && <button disabled={pending} onClick={() => start(() => confirmNok(p.id))} className="btn btn-ghost !border-fg/15 !px-2 !py-1 text-xs" title="Next of kin confirmed by phone">NOK confirmed</button>}
              {modes.nin !== "off" && p.ninMasked && p.ninStatus !== "verified" && <button disabled={pending} onClick={() => start(async () => say(p.id, await verifyPassengerNin(p.id)))} className="btn btn-ghost !border-fg/15 !px-2 !py-1 text-xs">Check NIN</button>}
              {modes.photoId !== "off" && !p.hasPhotoId && <span className="flex gap-1"><select value={idType[p.id] ?? ""} onChange={(e) => setIdType((m) => ({ ...m, [p.id]: e.target.value }))} className="field !w-auto !py-1 text-xs"><option value="">Photo ID…</option>{ID_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{idType[p.id] && <button disabled={pending} onClick={() => start(async () => say(p.id, await markPhotoId(p.id, idType[p.id])))} className="btn btn-ghost !border-fg/15 !px-2 !py-1 text-xs">Seen</button>}</span>}
              {modes.phoneOtp !== "off" && p.phone && p.level < 2 && (otp[p.id] === undefined
                ? <button disabled={pending} onClick={() => start(async () => { say(p.id, await sendPassengerOtp(p.id)); setOtp((o) => ({ ...o, [p.id]: "" })); })} className="btn btn-ghost !border-fg/15 !px-2 !py-1 text-xs">Send OTP</button>
                : <span className="flex gap-1"><input value={otp[p.id]} onChange={(e) => setOtp((o) => ({ ...o, [p.id]: e.target.value }))} placeholder="Code" className="field !w-20 !py-1 text-xs" /><button disabled={pending} onClick={() => start(async () => say(p.id, await verifyPassengerOtp(p.id, otp[p.id])))} className="btn btn-safe !px-2 !py-1 text-xs">Verify</button></span>)}
              {!p.phone && <button disabled={pending} onClick={() => start(async () => say(p.id, await smsTicketToNok(p.id)))} className="btn btn-ghost !border-fg/15 !px-2 !py-1 text-xs">SMS ticket to NOK</button>}
              <select value={p.boarding} onChange={(e) => start(() => setBoarding(p.id, e.target.value as "booked"))} className="field !w-auto !py-1 text-xs"><option value="booked">Booked</option><option value="boarded">Boarded</option><option value="no_show">No show</option></select>
            </div>
          )}
          <a href={p.ticketUrl} target="_blank" className="text-xs font-semibold text-safe underline">Ticket</a>
        </li>
      ))}
      {rows.length === 0 && <li className="p-6 text-center text-snow/50">No passengers yet.</li>}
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
