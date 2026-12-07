import { Pagination } from "@/components/ui/Pagination";
import { pageSlice, type Paging } from "@/lib/paging";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/admin/ActionForm";
import { StateLgaPicker } from "@/components/geo/StatePicker";
import { Badge, Card, EmergencyLine, Empty, RouteLine, type Tone } from "@/components/app/AppShell";
import { NavIcon } from "@/components/nav/Icon";
import MapView from "@/components/MapView";
import { mapClientConfig } from "@/lib/map/config";
import { distanceToPath, type LngLat } from "@/lib/geo";
import { nearestTown } from "@/lib/towns";
import { activePrivateTrip, myCompanions, myPrivateTrips, myVehicles, travellerProfile } from "@/lib/privateTrips";
import { PrivateLive } from "./PrivateLive";
import { PrivateJoinCode } from "./PrivateJoinCode";
import { FrscNotice } from "@/components/frsc/FrscNotice";
import { addMyCompanion, addMyVehicle, removeMyCompanion, removeMyVehicle, saveTravellerProfile, startMyTrip } from "./privateActions";

const hm = (d: Date) => new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const when = (d: Date) => new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
const inp = "field mt-1";
const lbl = "label !mb-0";
/** datetime-local default: 5 hours from now in Lagos time. */
const etaDefault = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 16);
const STATUS: Record<string, [string, Tone]> = { departed: ["On the way", "ok"], arrived: ["Arrived", "mute"], cancelled: ["Cancelled", "alert"], overdue: ["Overdue", "warn"] };

/** "My trip": a private traveller's own car, companions, the trip under way with its live track, and past trips. */
export async function PrivateTab({ phoneHash, paging }: { phoneHash: string; paging: Paging }) {
  const [prof, cars, comps, active, past] = await Promise.all([travellerProfile(phoneHash), myVehicles(phoneHash), myCompanions(phoneHash), activePrivateTrip(phoneHash), myPrivateTrips(phoneHash, 10)]);
  const history = past.filter((x) => !active || x.t.id !== active.t.id);

  if (active) {
    const route = (await db.select({ path: schema.routes.path }).from(schema.routes).where(eq(schema.routes.id, active.t.routeId)))[0];
    const path = (route?.path ?? []) as LngLat[];
    const trail = await db.select({ lat: schema.positions.lat, lon: schema.positions.lon }).from(schema.positions)
      .where(eq(schema.positions.tripId, active.t.id)).orderBy(asc(schema.positions.at)).limit(2000);
    const pos: LngLat | null = active.t.lastLon != null && active.t.lastLat != null ? [active.t.lastLon, active.t.lastLat] : null;
    const town = pos ? nearestTown(pos) : null;
    const progress = pos && path.length > 1 ? Math.round(Math.min(1, Math.max(0, distanceToPath(pos, path).progress)) * 100) : 0;
    const onBoard = await db.select({ seat: schema.passengers.seatNo }).from(schema.passengers).where(eq(schema.passengers.tripId, active.t.id));
    const due = active.p.lastCheckinAt ? Date.now() - active.p.lastCheckinAt.getTime() > active.p.checkinEveryMin * 60_000 : true;
    const late = active.p.expectedArrivalAt.getTime() < Date.now();
    return (
      <>
        <section className="card overflow-hidden" data-testid="private-trip">
          <div className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">Trip {active.t.code} · {active.v.plate}</p><RouteLine className="mt-1 font-semibold leading-snug" from={active.p.originLabel} to={active.p.destLabel} /><p className="mt-0.5 text-xs text-snow/50">{active.v.model}</p></div>
              <Badge tone={late ? "warn" : "ok"} dot>{late ? "Past ETA" : "On the way"}</Badge>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-mint transition-[width]" style={{ width: `${progress}%` }} /></div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-fg/[0.04] px-2 py-2"><p className="text-[10px] font-semibold uppercase tracking-[.06em] text-snow/45">Progress</p><p className="text-sm font-semibold tabular">{progress}%</p></div>
              <div className="rounded-xl bg-fg/[0.04] px-2 py-2"><p className="text-[10px] font-semibold uppercase tracking-[.06em] text-snow/45">Expected</p><p className="text-sm font-semibold tabular">{hm(active.p.expectedArrivalAt)}</p></div>
              <div className="rounded-xl bg-fg/[0.04] px-2 py-2"><p className="text-[10px] font-semibold uppercase tracking-[.06em] text-snow/45">On board</p><p className="text-sm font-semibold tabular">{onBoard.length}</p></div>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-snow/55"><NavIcon name="MapPin" size="sm" className="!h-4 !w-4 !bg-transparent" />{town ? `Near ${town.name}, ${town.state}` : "Waiting for the first location fix"} · expected {when(active.p.expectedArrivalAt)} WAT</p>
          </div>
          {path.length > 1 && (
            <div className="relative h-60 border-t border-fg/[0.06]" data-testid="private-map">
              <MapView config={mapClientConfig({ staff: false })} showToggle={false} persistView={false} fitTo={path}
                data={{ routes: [{ id: "r", path, highlight: true }], lines: trail.length > 1 ? [{ id: "trail", path: trail.map((p) => [p.lon, p.lat] as LngLat), color: "#3DDC97", width: 4 }] : [], points: pos ? [{ id: "me", lon: pos[0], lat: pos[1], label: "You", kind: "me" }] : [] }} />
            </div>
          )}
        </section>
        <PrivateJoinCode tripId={active.t.id} plate={active.v.plate} />
        <Card><PrivateLive tripId={active.t.id} code={active.t.code} dueCheckin={due} shared={!!active.p.shareTokenHash} hasNok={!!prof?.nokPhone} /></Card>
        <EmergencyLine />
        <History rows={history} paging={paging} />
      </>
    );
  }

  const parks = await db.select({ id: schema.parks.id, name: schema.parks.name, state: schema.parks.state }).from(schema.parks)
    .where(and(isNull(schema.parks.tenantId), eq(schema.parks.active, true))).orderBy(schema.parks.name).limit(300);
  return (
    <>
      <section className="card flex items-center gap-3 p-4">
        <NavIcon name="CarFront" size="lg" tint="mint" />
        <div className="min-w-0"><p className="font-semibold">Travelling in your own car?</p><p className="text-sm text-snow/60">Register your car and companions. <a href="/docs/private-trips" className="font-medium text-mint underline-offset-2 hover:underline">How it works</a></p></div>
      </section>

      <details className="card group p-4" open={!prof}>
        <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><Step n={1} done={!!prof} /><span className="min-w-0 flex-1 font-semibold">You {prof ? <span className="block truncate text-xs font-normal text-snow/55">{prof.name}</span> : <span className="block text-xs font-normal text-amber">Needed</span>}</span><Chevron /></summary>
        <ActionForm action={saveTravellerProfile} className="mt-4 grid gap-3">
          <label className={lbl}>Full name<input name="name" required defaultValue={prof?.name ?? ""} className={inp} /></label>
          <label className={lbl}>NIN (optional){prof?.ninMasked && <span className="normal-case text-snow/40"> · on file {prof.ninMasked}</span>}<input name="nin" inputMode="numeric" maxLength={11} className={inp} /></label>
          <label className={lbl}>Next of kin<input name="nokName" defaultValue={prof?.nokName ?? ""} className={inp} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label className={lbl}>Their phone<input name="nokPhone" type="tel" defaultValue={prof?.nokPhone ?? ""} className={inp} /></label>
            <label className={lbl}>Relationship<input name="nokRelationship" defaultValue={prof?.nokRelationship ?? ""} className={inp} /></label>
          </div>
          <button className="btn btn-primary">Save</button>
        </ActionForm>
      </details>

      <details className="card group p-4" open={!!prof && !cars.length}>
        <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><Step n={2} done={cars.length > 0} /><span className="min-w-0 flex-1 font-semibold">Your car <span className="block text-xs font-normal text-snow/55">{cars.length ? `${cars.length} registered` : "None yet"}</span></span><Chevron /></summary>
        {cars.map((c) => (
          <form key={c.id} action={async () => { "use server"; await removeMyVehicle(c.id); }} className="mt-3 flex items-center gap-3 rounded-xl bg-fg/[0.04] px-3 py-2.5 text-sm">
            <NavIcon name="CarFront" size="sm" /><span className="min-w-0 flex-1"><b className="tabular">{c.plate}</b><span className="block truncate text-xs text-snow/55">{c.model} · {c.color} · {c.seats} seats</span></span><button className="btn btn-sm btn-soft">Remove</button>
          </form>
        ))}
        <ActionForm action={addMyVehicle} resetOnOk className="mt-4 grid grid-cols-2 gap-3">
          <label className={lbl}>Plate<input name="plate" required placeholder="ABC-123-XY" className={inp} /></label>
          <label className={lbl}>Seats<input name="seats" type="number" min={2} max={18} defaultValue={5} className={inp} /></label>
          <label className={lbl}>Make and model<input name="make" required placeholder="Toyota Corolla" className={inp} /></label>
          <label className={lbl}>Colour<input name="colour" required placeholder="Silver" className={inp} /></label>
          <button className="btn btn-soft col-span-2">Add car</button>
        </ActionForm>
      </details>

      <details className="card group p-4">
        <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><Step n={3} done={comps.length > 0} /><span className="min-w-0 flex-1 font-semibold">Companions <span className="block text-xs font-normal text-snow/55">{comps.length ? `${comps.length} saved` : "Optional"}</span></span><Chevron /></summary>
        {comps.map((c) => (
          <form key={c.id} action={async () => { "use server"; await removeMyCompanion(c.id); }} className="mt-3 flex items-center gap-3 rounded-xl bg-fg/[0.04] px-3 py-2.5 text-sm">
            <NavIcon name="UserRound" size="sm" /><span className="min-w-0 flex-1">{c.name} <span className="block text-xs capitalize text-snow/55">{c.ageBand}{c.relationship ? ` · ${c.relationship}` : ""}</span></span><button className="btn btn-sm btn-soft">Remove</button>
          </form>
        ))}
        <ActionForm action={addMyCompanion} resetOnOk className="mt-4 grid grid-cols-2 gap-3">
          <label className={`${lbl} col-span-2`}>Name<input name="name" required className={inp} /></label>
          <label className={lbl}>Age<select name="ageBand" className={inp}><option value="adult">Adult</option><option value="child">Child</option><option value="infant">Infant</option></select></label>
          <label className={lbl}>Relationship<input name="relationship" className={inp} /></label>
          <label className={lbl}>Their next of kin<input name="nokName" className={inp} /></label>
          <label className={lbl}>NOK phone<input name="nokPhone" type="tel" className={inp} /></label>
          <button className="btn btn-soft col-span-2">Add companion</button>
        </ActionForm>
      </details>

      {prof && cars.length > 0 ? (
        <section className="card p-4">
          <div className="mb-4 flex items-center gap-3"><Step n={4} /><p className="font-semibold">Start a trip</p></div>
          <ActionForm action={startMyTrip} className="grid gap-3">
            <label className={lbl}>Car<select name="vehicleId" className={inp}>{cars.map((c) => <option key={c.id} value={c.id}>{c.plate} · {c.model}</option>)}</select></label>
            <fieldset className="grid gap-2 rounded-xl bg-fg/[0.03] p-3 ring-1 ring-fg/[0.06]"><legend className="label !mb-0 px-1">From</legend>
              <StateLgaPicker stateName="originState" lgaName="originLga" stacked />
              <label className={lbl}>…or a motor park<select name="originPark" className={inp}><option value="">—</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </fieldset>
            <fieldset className="grid gap-2 rounded-xl bg-fg/[0.03] p-3 ring-1 ring-fg/[0.06]"><legend className="label !mb-0 px-1">To</legend>
              <StateLgaPicker stateName="destState" lgaName="destLga" stacked />
              <label className={lbl}>…or a motor park<select name="destPark" className={inp}><option value="">—</option>{parks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </fieldset>
            <label className={lbl}>Expected arrival (WAT)<input name="eta" type="datetime-local" required defaultValue={etaDefault()} className={inp} /></label>
            {comps.length > 0 && (
              <fieldset className="grid gap-1"><legend className="label">Who is with you</legend>
                {comps.map((c) => <label key={c.id} className="flex min-h-11 items-center gap-3 rounded-xl px-1 text-sm"><input type="checkbox" name="companion" value={c.id} className="h-5 w-5 accent-[var(--color-mint)]" /> {c.name}</label>)}
              </fieldset>
            )}
            <label className={lbl}>Check-in reminder<select name="checkinEvery" defaultValue="60" className={inp}><option value="30">Every 30 min</option><option value="60">Every hour</option><option value="120">Every 2 hours</option></select></label>
            <button className="btn btn-primary btn-lg" data-testid="private-start">Start trip</button>
            <FrscNotice />
          </ActionForm>
        </section>
      ) : <Empty icon="CarFront" title="Almost ready">Save your profile and add a car to start a trip.</Empty>}
      <History rows={history} paging={paging} />
    </>
  );
}

function Step({ n, done }: { n: number; done?: boolean }) {
  return <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${done ? "bg-mint/15 text-mint" : "bg-fg/8 text-snow/70"}`} aria-hidden>{done ? "✓" : n}</span>;
}
function Chevron() {
  return <NavIcon name="ChevronDown" size="sm" className="!bg-transparent text-snow/40 transition group-open:rotate-180" />;
}

function History({ rows, paging }: { rows: Awaited<ReturnType<typeof myPrivateTrips>>; paging: Paging }) {
  if (!rows.length) return null;
  return (
    <Card icon="History" title="Past trips">
      <ul className="divide-y divide-fg/[0.06]" data-testid="private-history">
        {pageSlice(rows, paging).map((x) => {
          const [label, tone] = STATUS[x.t.status] ?? [x.t.status, "mute" as Tone];
          return (
            <li key={x.t.id} className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
              <span className="min-w-0"><RouteLine className="font-medium" from={x.p.originLabel} to={x.p.destLabel} /><span className="text-xs text-snow/50">{x.t.code} · {x.plate} · {when(x.t.departedAt ?? x.t.createdAt)} WAT</span></span>
              <Badge tone={tone}>{label}</Badge>
            </li>
          );
        })}
      </ul>
      <Pagination name="private" total={rows.length} page={paging.page} size={paging.size} className="mt-2" />
    </Card>
  );
}
